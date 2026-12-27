import { isDeepStrictEqual } from 'node:util'
import { type Floor, type OfficePlan, type PlacedObject, roomAt } from '@office/contracts'

export interface PlanChanges {
  /** Rooms, walls, floors or the name: everything but what stands on the floor. */
  building: boolean
  /** Departments of the rooms where an object changes, arrives or leaves. Null: a place of nobody. */
  departments: Set<string | null>
}

/** What one plan changes of another and where, whatever the order the elements come in. */
export function planChanges(before: OfficePlan, after: OfficePlan): PlanChanges {
  const [was, is] = [standing(before), standing(after)]
  const departments = new Set<string | null>()
  for (const id of new Set([...was.keys(), ...is.keys()])) {
    const [old, now] = [was.get(id), is.get(id)]
    if (old && now && old.floor.id === now.floor.id && isDeepStrictEqual(old.object, now.object)) {
      continue
    }
    for (const place of [old, now]) {
      if (place) for (const departmentId of departmentsAt(place)) departments.add(departmentId)
    }
  }
  return { building: !isDeepStrictEqual(buildingOf(before), buildingOf(after)), departments }
}

interface Place {
  floor: Floor
  object: PlacedObject
}

/** Ids are unique in the whole plan, also across floors. */
const standing = ({ floors }: OfficePlan) =>
  new Map<string, Place>(
    floors.flatMap((floor) =>
      floor.objects.map((object): [string, Place] => [object.id, { floor, object }]),
    ),
  )

/** Where it is and where it says it is: nothing makes the two agree, so both count. */
function departmentsAt({ floor, object }: Place) {
  const under = roomAt(floor, object.position.x, object.position.z)
  const said = object.roomId === null ? under : floor.rooms.find(({ id }) => id === object.roomId)
  return [under?.departmentId ?? null, said?.departmentId ?? null]
}

const buildingOf = ({ floors, ...plan }: OfficePlan) => ({
  ...plan,
  floors: byId(floors).map(({ objects: _, ...floor }) => ({
    ...floor,
    rooms: byId(floor.rooms),
    walls: byId(floor.walls),
  })),
})
const byId = <T extends { id: string }>(items: T[]) =>
  items.toSorted((a, b) => (a.id < b.id ? -1 : 1))
