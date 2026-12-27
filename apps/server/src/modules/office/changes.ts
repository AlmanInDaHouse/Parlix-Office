import { isDeepStrictEqual } from 'node:util'
import {
  type Floor,
  type OfficePlan,
  type PlacedObject,
  type PlanSubject,
  roomAt,
} from '@office/contracts'

export interface PlanChanges {
  /** Rooms, walls, floors or the name: everything but what stands on the floor. */
  building: boolean
  /** Departments of the rooms where an object changes, arrives or leaves. Null: a place of nobody. */
  departments: Set<string | null>
  /** Whoever was nowhere in the plan before. */
  arrivals: PlacedSubject[]
}

/** Somebody or something with a place in the plan, and where the plan says so. */
export interface PlacedSubject {
  ref: PlanSubject
  path: (string | number)[]
}

/**
 * What one plan changes of another and where. Objects can come in any order, because it says nothing.
 * That of the floors, the rooms and the walls is part of the building.
 */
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
  const there = new Set(subjectsIn(before).map(({ ref }) => keyOf(ref)))
  return {
    building: !isDeepStrictEqual(buildingOf(before), buildingOf(after)),
    departments,
    arrivals: subjectsIn(after).filter(({ ref }) => !there.has(keyOf(ref))),
  }
}

export const keyOf = (ref: PlanSubject) => `${ref.type}:${ref.id}`

export const subjectsIn = ({ floors }: OfficePlan): PlacedSubject[] =>
  floors.flatMap((floor, f) =>
    floor.objects.flatMap(({ ref }, o) =>
      ref ? [{ ref, path: ['plan', 'floors', f, 'objects', o, 'ref'] }] : [],
    ),
  )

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
  floors: floors.map(({ objects: _, ...floor }) => floor),
})
