import { MeshStandardMaterial } from 'three'
import { describe, expect, it } from 'vitest'
import { footprintOf } from '../src/geometry/footprint.ts'
import { daylightAt } from '../src/light/daylight.ts'
import { type Lamp, lampsOf, lightAt, paintLamps } from '../src/light/lamps.ts'
import { createOfficeLight } from '../src/light/shading.ts'
import { turnOn } from '../src/light/turnOn.ts'
import { GLOWS } from '../src/materials/paints.ts'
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

describe('what stands on a table', () => {
  const share = (piece: string, elevationMeters: number) => {
    const floor = floorOf({
      rooms: [room('a', [0, 0, 10, 10])],
      objects: [object('l', piece, [5, 5], { elevationMeters })],
    })
    const all = lampsOf(
      floor,
      floor.objects.map((each) => footprintOf(each, floor, { x: 1, z: 1 })),
    )
    const map = paintLamps(all, floor, AREA)
    return { here: lightAt(map, 2.5, 2.7)[3], far: lightAt(map, 0.2, 0.2)[3] }
  }

  it.each(['lamp.desk', 'device.monitor-27', 'device.laptop'])(
    '%s lights the table, and the floor under it knows that it is not for it',
    (piece) => {
      expect(share(piece, 0.74).here).toBeGreaterThan(0.1)
      expect(share(piece, 0.74).far).toBe(0)
      expect(share(piece, 0).here).toBe(0)
    },
  )

  it('is most of the light next to a desk lamp, and none of the one of a floor lamp', () => {
    expect(share('lamp.desk', 0.74).here).toBeGreaterThan(0.6)
    expect(share('lamp.floor', 0).here).toBe(0)
  })
})

describe('at night', () => {
  const at = (hour: number) => {
    const light = createOfficeLight()
    const screen = new MeshStandardMaterial({ emissive: '#ffffff', emissiveIntensity: 0 })
    turnOn(light, { screen }, daylightAt(hour).lamps)
    // The first one is of what does not shine: whoever counts wrong turns the whole office on.
    const [none, ...glows] = light.uniforms.officeGlows.value.map(({ r, g, b }) => r + g + b)
    const { lamp = 0, pilot = 0 } = Object.fromEntries(GLOWS.map((name, i) => [name, glows[i]]))
    return {
      room: light.uniforms.officeLampsAmount.value,
      none,
      lampshade: lamp,
      screen: screen.emissiveIntensity,
      pilot,
    }
  }

  it('the lamps light up, and the rooms with them', () => {
    expect(at(12)).toMatchObject({ room: 0, lampshade: 0, none: 0 })
    expect(at(22)).toMatchObject({ room: 1, none: 0 })
    expect(at(22).lampshade).toBeGreaterThan(1)
  })

  it('screens and pilots stand out more than by day, when they can already be seen', () => {
    expect(at(12).screen).toBeGreaterThan(0.3)
    expect(at(22).screen).toBeGreaterThan(at(12).screen)
    expect(at(22).pilot).toBeGreaterThan(at(12).pilot)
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
