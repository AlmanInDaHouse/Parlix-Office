import {
  type Floor,
  metersToTiles,
  type PlacedObject,
  roomContains,
  wallLengthMeters,
} from '@office/contracts'
import { brisaNorte } from '@office/testkit'
import { describe, expect, it } from 'vitest'
import { type PieceSpec, pieceSpec } from '../src/catalog/index.ts'

const floor = brisaNorte.plan.floors[0] as Floor
interface Box {
  x0: number
  x1: number
  z0: number
  z1: number
}
interface Item {
  object: PlacedObject
  spec: PieceSpec
  box: Box
}

/** Footprint in tiles. Every piece of the example office is square to the walls. */
const items: Item[] = floor.objects.map((object) => {
  const spec = pieceSpec(object.piece)
  if (!spec) throw new Error(`Pieza desconocida: ${object.piece}`)
  const quarter = object.rotation % 180 === 90
  const w = metersToTiles(quarter ? spec.size.d : spec.size.w) / 2
  const d = metersToTiles(quarter ? spec.size.w : spec.size.d) / 2
  const { x, z } = object.position
  return { object, spec, box: { x0: x - w, x1: x + w, z0: z - d, z1: z + d } }
})
const overlap = (a: Box, b: Box) =>
  Math.min(Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0))
const onFloor = items.filter(({ spec }) => spec.mount === 'floor' && spec.blocks)

describe('the example office', () => {
  it('keeps every piece inside its room and off the walls', () => {
    const outside = items.filter(({ object, box }) => {
      const room = floor.rooms.find(({ id }) => id === object.roomId)
      const corners = [
        [box.x0, box.z0],
        [box.x1, box.z0],
        [box.x0, box.z1],
        [box.x1, box.z1],
      ] as const
      return !room || corners.some(([x, z]) => !roomContains(room, x, z))
    })
    const inWall = items.filter(
      ({ spec, box }) =>
        spec.mount !== 'wall' &&
        floor.walls.some((wall) => {
          const half = metersToTiles(wall.thicknessMeters) / 2
          const face: Box = {
            x0: Math.min(wall.a.x, wall.b.x) - (wall.a.x === wall.b.x ? half : 0),
            x1: Math.max(wall.a.x, wall.b.x) + (wall.a.x === wall.b.x ? half : 0),
            z0: Math.min(wall.a.z, wall.b.z) - (wall.a.z === wall.b.z ? half : 0),
            z1: Math.max(wall.a.z, wall.b.z) + (wall.a.z === wall.b.z ? half : 0),
          }
          return overlap(box, face) > 0.01
        }),
    )
    expect(outside.map(({ object }) => object.id)).toEqual([])
    expect(inWall.map(({ object }) => object.id)).toEqual([])
  })

  it('has no piece on top of another; a chair may go a little under its desk', () => {
    const clashes = onFloor.flatMap((a, index) =>
      onFloor
        .slice(index + 1)
        .filter((b) => {
          const seats = [a, b].filter(({ spec }) => spec.category === 'seat').length
          return overlap(a.box, b.box) > (seats === 1 ? metersToTiles(0.2) : 0.01)
        })
        .map((b) => `${a.object.id} / ${b.object.id}`),
    )
    expect(clashes).toEqual([])
  })

  it('rests what goes on a desk on something of that height', () => {
    const floating = items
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
    expect(floating.map(({ object }) => object.id)).toEqual([])
  })

  it('hangs what goes on a wall from a wall, and not in front of a window or a door', () => {
    const loose = items
      .filter(({ spec }) => spec.mount === 'wall')
      .filter(
        ({ object: { position, rotation }, box }) =>
          !floor.walls.some((wall) => {
            const upright = wall.a.x === wall.b.x
            const away = upright ? position.x - wall.a.x : position.z - wall.a.z
            const facesAway = { 0: [false, 1], 90: [true, 1], 180: [false, -1], 270: [true, -1] }
            const [axis, sign] = facesAway[rotation as 0] as [boolean, number]
            if (axis !== upright || away * sign <= 0 || away * sign > 0.5) return false
            const start = upright ? wall.a.z : wall.a.x
            const [from, to] = upright ? [box.z0, box.z1] : [box.x0, box.x1]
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
    expect(loose.map(({ object }) => object.id)).toEqual([])
  })

  it('leaves 80 cm free on both sides of every door and gap', () => {
    const reach = metersToTiles(0.8)
    const blocked = floor.walls.flatMap((wall) =>
      wall.openings
        .filter(({ kind }) => kind !== 'window')
        .flatMap(({ id, offsetMeters, widthMeters }) => {
          const along = (meters: number) => meters / wallLengthMeters(wall)
          const at = (t: number) => ({
            x: wall.a.x + (wall.b.x - wall.a.x) * t,
            z: wall.a.z + (wall.b.z - wall.a.z) * t,
          })
          const [p, q] = [at(along(offsetMeters)), at(along(offsetMeters + widthMeters))]
          const upright = wall.a.x === wall.b.x
          const clear: Box = {
            x0: Math.min(p.x, q.x) - (upright ? reach : 0),
            x1: Math.max(p.x, q.x) + (upright ? reach : 0),
            z0: Math.min(p.z, q.z) - (upright ? 0 : reach),
            z1: Math.max(p.z, q.z) + (upright ? 0 : reach),
          }
          return onFloor
            .filter(({ box }) => overlap(box, clear) > 0.01)
            .map(({ object }) => `${id} / ${object.id}`)
        }),
    )
    expect(blocked).toEqual([])
  })
})
