import {
  type Floor,
  metersToTiles,
  type PlacedObject,
  roomContains,
  type Wall,
  wallLengthMeters,
} from '@office/contracts'
import { type PieceSpec, pieceSpec } from '../src/catalog/index.ts'

interface Box {
  x0: number
  x1: number
  z0: number
  z1: number
}
interface Item {
  object: PlacedObject
  spec: PieceSpec
  /** Footprint in tiles. Only for pieces that are square to the walls. */
  box: Box
}

function itemsOf(floor: Floor): Item[] {
  return floor.objects.map((object) => {
    const spec = pieceSpec(object.piece)
    if (!spec) throw new Error(`Pieza desconocida: ${object.piece}`)
    const quarter = object.rotation % 180 === 90
    const w = metersToTiles(quarter ? spec.size.d : spec.size.w) / 2
    const d = metersToTiles(quarter ? spec.size.w : spec.size.d) / 2
    const { x, z } = object.position
    return { object, spec, box: { x0: x - w, x1: x + w, z0: z - d, z1: z + d } }
  })
}
const overlap = (a: Box, b: Box) =>
  Math.min(Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0))
const upright = (wall: Wall) => wall.a.x === wall.b.x
const blocking = (items: Item[]) =>
  items.filter(({ spec }) => spec.mount === 'floor' && spec.blocks)
const isTable = ({ spec }: Item) => spec.id.startsWith('desk.') || spec.id.startsWith('table.')
/** Where somebody sitting there looks, by the rotation of the chair. */
const AHEAD: Record<number, [x: number, z: number]> = {
  0: [0, 1],
  90: [1, 0],
  180: [0, -1],
  270: [-1, 0],
}

function faceOf(wall: Wall): Box {
  const half = metersToTiles(wall.thicknessMeters) / 2
  return {
    x0: Math.min(wall.a.x, wall.b.x) - (upright(wall) ? half : 0),
    x1: Math.max(wall.a.x, wall.b.x) + (upright(wall) ? half : 0),
    z0: Math.min(wall.a.z, wall.b.z) - (upright(wall) ? 0 : half),
    z1: Math.max(wall.a.z, wall.b.z) + (upright(wall) ? 0 : half),
  }
}

/**
 * What a mover would complain about, piece by piece and with the real size of each one. Every list
 * is empty in an office where one could work.
 */
export const COMPLAINTS = {
  'is outside its room': (floor: Floor) =>
    itemsOf(floor)
      .filter(({ object, box }) => {
        const room = floor.rooms.find(({ id }) => id === object.roomId)
        const corners = [
          [box.x0, box.z0],
          [box.x1, box.z0],
          [box.x0, box.z1],
          [box.x1, box.z1],
        ] as const
        return !room || corners.some(([x, z]) => !roomContains(room, x, z))
      })
      .map(({ object }) => object.id),

  'goes into a wall': (floor: Floor) =>
    itemsOf(floor)
      .filter(
        ({ spec, box }) =>
          spec.mount !== 'wall' && floor.walls.some((wall) => overlap(box, faceOf(wall)) > 0.01),
      )
      .map(({ object }) => object.id),

  /** A chair may go a little under its table, and under nothing else. */
  'is on top of another one': (floor: Floor) => {
    const items = blocking(itemsOf(floor))
    return items.flatMap((a, index) =>
      items
        .slice(index + 1)
        .filter((b) => {
          const isTucked =
            [a, b].some(({ spec }) => spec.category === 'seat') && [a, b].some(isTable)
          return overlap(a.box, b.box) > (isTucked ? metersToTiles(0.2) : 0.01)
        })
        .map((b) => `${a.object.id} / ${b.object.id}`),
    )
  },

  'turns its back on its table': (floor: Floor) => {
    const items = blocking(itemsOf(floor))
    const tables = items.filter(isTable)
    return items
      .filter(({ spec }) => spec.id.startsWith('chair.'))
      .filter(({ object: { position, rotation }, box }) => {
        const [x, z] = AHEAD[rotation] ?? [0, 0]
        const reach = metersToTiles(0.3)
        const inFront = {
          x0: box.x0 + x * reach,
          x1: box.x1 + x * reach,
          z0: box.z0 + z * reach,
          z1: box.z1 + z * reach,
        }
        const isAhead = (table: Item) => {
          const middle = [
            (table.box.x0 + table.box.x1) / 2,
            (table.box.z0 + table.box.z1) / 2,
          ] as const
          return (middle[0] - position.x) * x + (middle[1] - position.z) * z > 0
        }
        return !tables.some((table) => overlap(table.box, inFront) > 0 && isAhead(table))
      })
      .map(({ object }) => object.id)
  },

  'floats, with nothing of that height below': (floor: Floor) => {
    const items = itemsOf(floor)
    return items
      .filter(({ spec }) => spec.mount === 'surface')
      .filter(
        ({ object, box }) =>
          !items.some(
            (under) =>
              under.spec.surface === object.elevationMeters &&
              box.x0 >= under.box.x0 - 0.01 &&
              box.x1 <= under.box.x1 + 0.01 &&
              box.z0 >= under.box.z0 - 0.01 &&
              box.z1 <= under.box.z1 + 0.01,
          ),
      )
      .map(({ object }) => object.id)
  },

  'hangs from nothing, or in front of a hole': (floor: Floor) =>
    itemsOf(floor)
      .filter(({ spec }) => spec.mount === 'wall')
      .filter(
        ({ object: { position, rotation }, box }) =>
          !floor.walls.some((wall) => {
            const stands = upright(wall)
            const away = stands ? position.x - wall.a.x : position.z - wall.a.z
            const facesAway = { 0: [false, 1], 90: [true, 1], 180: [false, -1], 270: [true, -1] }
            const [axis, sign] = facesAway[rotation as 0] as [boolean, number]
            if (axis !== stands || away * sign <= 0 || away * sign > 0.5) return false
            const start = stands ? wall.a.z : wall.a.x
            const [from, to] = stands ? [box.z0, box.z1] : [box.x0, box.x1]
            const inside = from >= start && to <= start + metersToTiles(wallLengthMeters(wall))
            return (
              inside &&
              wall.openings.every(({ offsetMeters, widthMeters }) => {
                const hole = start + metersToTiles(offsetMeters)
                return to <= hole || from >= hole + metersToTiles(widthMeters)
              })
            )
          }),
      )
      .map(({ object }) => object.id),

  'leaves less than 80 cm in front of a door': (floor: Floor) => {
    const reach = metersToTiles(0.8)
    const items = blocking(itemsOf(floor))
    return floor.walls.flatMap((wall) =>
      wall.openings
        .filter(({ kind }) => kind !== 'window')
        .flatMap(({ id, offsetMeters, widthMeters }) => {
          const along = (meters: number) => meters / wallLengthMeters(wall)
          const at = (t: number) => ({
            x: wall.a.x + (wall.b.x - wall.a.x) * t,
            z: wall.a.z + (wall.b.z - wall.a.z) * t,
          })
          const [p, q] = [at(along(offsetMeters)), at(along(offsetMeters + widthMeters))]
          const clear: Box = {
            x0: Math.min(p.x, q.x) - (upright(wall) ? reach : 0),
            x1: Math.max(p.x, q.x) + (upright(wall) ? reach : 0),
            z0: Math.min(p.z, q.z) - (upright(wall) ? 0 : reach),
            z1: Math.max(p.z, q.z) + (upright(wall) ? 0 : reach),
          }
          return items
            .filter(({ box }) => overlap(box, clear) > 0.01)
            .map(({ object }) => `${id} / ${object.id}`)
        }),
    )
  },
} satisfies Record<string, (floor: Floor) => string[]>
