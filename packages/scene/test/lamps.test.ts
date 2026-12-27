import { describe, expect, it } from 'vitest'
import { footprintOf } from '../src/geometry/footprint.ts'
import { type Lamp, lampsOf, lightAt, paintLamps } from '../src/light/lamps.ts'
import { door, floorOf, object, room, wall } from './floors.ts'

const AREA = { minX: -1, minZ: -1, width: 12, depth: 7 }
const lamp = (x: number, z: number): Lamp => ({
  x,
  z,
  height: 2.4,
  reach: 6,
  color: [1, 1, 1],
  power: 10,
})
/** Two rooms of 5 × 5 m, one beside the other. */
const twoRooms = (middle: Parameters<typeof wall>[3] = {}) =>
  floorOf({
    rooms: [room('a', [0, 0, 10, 10]), room('b', [10, 0, 10, 10])],
    walls: [wall('medio', [10, 0], [10, 10], middle)],
  })
const seen = (floor: ReturnType<typeof floorOf>, x: number, z: number) =>
  lightAt(paintLamps([lamp(2.5, 2.5)], floor, AREA), x, z)[0]

describe('the light of the lamps', () => {
  it('fades as it goes away', () => {
    const floor = twoRooms()
    expect(seen(floor, 2.5, 2.5)).toBeGreaterThan(seen(floor, 3.5, 2.5))
    expect(seen(floor, 3.5, 2.5)).toBeGreaterThan(seen(floor, 4.5, 2.5))
    expect(seen(floor, 4.5, 2.5)).toBeGreaterThan(0)
  })

  it('does not go through a wall', () => {
    expect(seen(twoRooms(), 5.3, 2.5)).toBe(0)
    expect(seen(twoRooms(), 4.8, 2.5)).toBeGreaterThan(0)
  })

  it('goes through glass, doors and passages, and only through them', () => {
    expect(seen(twoRooms({ material: 'glass' }), 5.6, 2.5)).toBeGreaterThan(0)
    const withDoor = twoRooms({ openings: [door(2)] })
    expect(seen(withDoor, 5.6, 2.5)).toBeGreaterThan(0)
    expect(seen(withDoor, 5.6, 4.5)).toBe(0)
  })
})

describe('the lamps of an office', () => {
  const lampsIn = (floor: ReturnType<typeof floorOf>) =>
    lampsOf(
      floor,
      floor.objects.map((each) => footprintOf(each, floor, { x: 1, z: 1 })),
    )

  it('hang over every room, also over the arm of an L', () => {
    const floor = floorOf({ rooms: [room('l', [0, 0, 6, 6], [0, 6, 14, 5])] })
    const lamps = lampsIn(floor)
    expect(lamps.some(({ x, z }) => x < 3 && z < 3)).toBe(true)
    expect(lamps.some(({ x, z }) => x > 4 && z > 3)).toBe(true)
    for (const { x, z } of lamps) {
      expect(x > 0 && x < 7 && z > 0 && z < 5.5 && (x < 3 || z > 3), `${x} ${z}`).toBe(true)
    }
  })

  it('include the ones on the desks and what screens give to whoever looks at them', () => {
    const none = lampsIn(floorOf({}))
    expect(none).toEqual([])
    const [desk] = lampsIn(floorOf({ objects: [object('l', 'lamp.desk', [4, 4])] }))
    expect(desk).toMatchObject({ x: 2, z: expect.closeTo(2.1) })
    const [screen] = lampsIn(
      floorOf({ objects: [object('m', 'device.monitor-27', [4, 4], { rotation: 90 })] }),
    )
    expect(screen?.x).toBeGreaterThan(2.2)
    expect(screen?.z).toBeCloseTo(2)
  })
})
