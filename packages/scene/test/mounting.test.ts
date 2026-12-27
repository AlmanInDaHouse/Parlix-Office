import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { footprintOf } from '../src/geometry/footprint.ts'
import { CUT_HEIGHT } from '../src/geometry/walls.ts'
import { placedAt } from '../src/pieces/placedAt.ts'
import { floorOf, object, room, wall } from './floors.ts'

const rooms = [room('sala', [0, 0, 20, 10])]
const walls = [
  wall('norte', [0, 0], [20, 0]),
  wall('sur', [0, 10], [20, 10]),
  wall('medio', [10, 0], [10, 10]),
]
const TO_CAMERA = { x: 1, z: 1 }
const on = (piece: string, at: [number, number], elevationMeters: number, rotation = 0) => {
  const hung = object('o', piece, at, { elevationMeters, rotation })
  const { bottom, top } = footprintOf(hung, floorOf({ rooms, walls, objects: [hung] }), TO_CAMERA)
  return { bottom, top }
}

describe('what hangs on a wall that has been cut', () => {
  it('comes down until it fits under the cut', () => {
    expect(on('decor.whiteboard-180', [5, 0.5], 0.9)).toEqual({
      bottom: expect.closeTo(CUT_HEIGHT.back - 1.2),
      top: expect.closeTo(CUT_HEIGHT.back),
    })
  })

  it('stays where it is when it already fits', () => {
    expect(on('decor.picture-90', [5, 0.5], 0.7)).toEqual({ bottom: 0.7, top: expect.closeTo(1.3) })
  })

  it('is cut with the wall when the wall is one of the low ones in front', () => {
    expect(on('decor.whiteboard-180', [5, 9.5], 0.9, 180)).toEqual({
      bottom: 0,
      top: expect.closeTo(CUT_HEIGHT.front),
    })
  })

  it('looks at the wall behind it, not at the nearest corner', () => {
    expect(on('decor.whiteboard-180', [10.5, 1], 0.9, 90).top).toBeCloseTo(CUT_HEIGHT.inner)
  })

  it('leaves alone what stands on the floor or on a table', () => {
    expect(on('cabinet.tall-100', [5, 0.5], 0)).toEqual({ bottom: 0, top: 1.95 })
    expect(on('device.monitor-27', [5, 0.5], 0.74).bottom).toBe(0.74)
  })
})

describe('where a piece is drawn', () => {
  /** Where a point of the drawing ends up. Drawings stand on y = 0 and look to +z. */
  const drawn = (piece: string, extra: Parameters<typeof object>[3], point: Vector3) => {
    const placed = object('o', piece, [6, 4], extra)
    const floor = floorOf({ rooms, walls, objects: [placed] })
    const { x, y, z } = point.applyMatrix4(placedAt(footprintOf(placed, floor, TO_CAMERA)))
    return { x: expect.closeTo(x), y: expect.closeTo(y), z: expect.closeTo(z) }
  }

  it('is on top of the table when that is where it stands', () => {
    const foot = drawn('device.monitor-27', { elevationMeters: 0.74 }, new Vector3(0, 0, 0))
    expect({ x: 3, y: 0.74, z: 2 }).toEqual(foot)
  })

  it('looks where the plan says: a quarter turn takes the front from +z to +x', () => {
    const front = drawn('chair.office', { rotation: 90 }, new Vector3(0, 0.5, 1))
    expect({ x: 4, y: 0.5, z: 2 }).toEqual(front)
  })

  it('is as tall as what is left of it when the wall is cut', () => {
    const board = object('o', 'decor.whiteboard-180', [5, 9.5], { rotation: 180 })
    const floor = floorOf({ rooms, walls, objects: [board] })
    const top = new Vector3(0, 1.2, 0).applyMatrix4(placedAt(footprintOf(board, floor, TO_CAMERA)))
    expect(top.y).toBeCloseTo(CUT_HEIGHT.front)
  })
})
