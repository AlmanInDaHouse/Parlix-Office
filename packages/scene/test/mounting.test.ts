import { describe, expect, it } from 'vitest'
import { footprintOf } from '../src/geometry/footprint.ts'
import { CUT_HEIGHT } from '../src/geometry/walls.ts'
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
