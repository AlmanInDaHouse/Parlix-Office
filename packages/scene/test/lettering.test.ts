import { TILE_METERS } from '@office/contracts'
import { brisaNorte } from '@office/testkit'
import { describe, expect, it } from 'vitest'
import { VIEW_ANGLES } from '../src/camera/rig.ts'
import { footprintOf } from '../src/geometry/footprint.ts'
import { hit } from '../src/input/pick.ts'
import { towards } from '../src/light/SkyDome.ts'
import { type LetteringBlock, placeLettering } from '../src/marks/placeLettering.ts'
import { floorOf, object, room, wall } from './floors.ts'

const TO_CAMERA = { x: 1, z: 1 }
/** A name four times as wide as its letters are high, and the same on its side. */
const ACROSS: LetteringBlock = { w: 4, d: 1.8, weight: 1 }
const UPWARDS: LetteringBlock = { w: 1.8, d: 4, weight: 0.8 }

const footprintsOf = (floor: ReturnType<typeof floorOf>) =>
  floor.objects.map((each) => footprintOf(each, floor, TO_CAMERA))
const place = (floor: ReturnType<typeof floorOf>, blocks = [ACROSS, UPWARDS]) => {
  const [first] = floor.rooms
  if (!first) throw new Error('sin sala')
  return placeLettering(first, floor, footprintsOf(floor), blocks)
}

describe('the name of a room, painted on its floor', () => {
  it('goes inside the room, away from the walls', () => {
    const spot = place(floorOf({ rooms: [room('a', [0, 0, 12, 10])] }))
    if (!spot) throw new Error('hay sitio')
    expect(spot.x).toBeGreaterThan(0.1)
    expect(spot.z).toBeGreaterThan(0.1)
    expect(spot.x + spot.w).toBeLessThan(5.9)
    expect(spot.z + spot.d).toBeLessThan(4.9)
    expect(spot.block).toBe(ACROSS)
  })

  it('does not go under the furniture', () => {
    const floor = floorOf({
      rooms: [room('a', [0, 0, 12, 10])],
      objects: [
        object('mesa', 'table.meeting-360', [6, 7]),
        object('alfombra', 'decor.rug-300', [6, 2]),
      ],
    })
    const spot = place(floor)
    if (!spot) throw new Error('hay sitio')
    for (const { x, z, w, d, object } of footprintsOf(floor)) {
      const isApart =
        spot.x > x + w / 2 ||
        spot.x + spot.w < x - w / 2 ||
        spot.z > z + d / 2 ||
        spot.z + spot.d < z - d / 2
      expect(isApart, object.id).toBe(true)
    }
  })

  it('only needs clear floor under what is written, not in the empty end of a short line', () => {
    // Two bins in front leave a narrow strip along the back, and some room before the first one.
    const floor = floorOf({
      rooms: [room('a', [0, 0, 12, 3])],
      objects: [object('una', 'decor.bin', [4.4, 2.4]), object('otra', 'decor.bin', [8.8, 2.4])],
    })
    const whole: LetteringBlock = { w: 9, d: 3, weight: 1 }
    const lines = [
      { x: 0, z: 0, w: 9, d: 1 },
      { x: 0, z: 1, w: 2, d: 2 },
    ]
    const heightOf = (block: LetteringBlock) => place(floor, [block])?.height ?? 0
    expect(heightOf({ ...whole, lines })).toBeGreaterThan(heightOf(whole) + 0.1)
  })

  it('is not hidden from the camera by the wall in front', () => {
    const floor = floorOf({
      rooms: [room('a', [0, 0, 12, 10]), room('b', [0, 10, 12, 10])],
      walls: [wall('entre-las-dos', [0, 10], [12, 10])],
    })
    // The wall is 1.2 m high and the camera looks at 33°: it covers more than a metre of floor.
    const spot = place(floor)
    expect((spot?.z ?? 9) + (spot?.d ?? 0)).toBeLessThan(5 - 1)
  })

  it('leaves free the place where the bubble of an agent is going to be', () => {
    const agent = { type: 'agent', id: 'a' } as const
    const floor = floorOf({
      rooms: [room('a', [0, 0, 12, 10])],
      objects: [object('figura', 'avatar.agent', [9, 8], { ref: agent })],
    })
    const spot = place(floor)
    if (!spot) throw new Error('hay sitio')
    // From the usual camera, the bubble over a head covers the floor about two metres behind it.
    const behind = { x: 4.5 - 1.8, z: 4 - 1.8 }
    const isCovered =
      behind.x > spot.x &&
      behind.x < spot.x + spot.w &&
      behind.z > spot.z &&
      behind.z < spot.z + spot.d
    expect(isCovered).toBe(false)
  })

  it('goes on its side in a narrow room', () => {
    const spot = place(floorOf({ rooms: [room('a', [0, 0, 3, 12])] }))
    expect(spot?.block).toBe(UPWARDS)
  })

  it('gets smaller before giving up, and gives up in a cupboard', () => {
    const [big, small] = [
      place(floorOf({ rooms: [room('a', [0, 0, 12, 10])] })),
      place(floorOf({ rooms: [room('a', [0, 0, 4, 4])] })),
    ]
    expect(small).not.toBeNull()
    expect(small?.height ?? 1).toBeLessThan(big?.height ?? 0)
    expect(place(floorOf({ rooms: [room('a', [0, 0, 2, 2])] }))).toBeNull()
  })

  it('sees through glass, and not through a wall', () => {
    const behind = (material: 'glass' | 'plaster') =>
      place(
        floorOf({
          rooms: [room('a', [0, 0, 5, 4]), room('b', [0, 4, 5, 6])],
          walls: [wall('delante', [0, 4], [5, 4], { material })],
        }),
      )
    expect(behind('glass')?.height ?? 0).toBeGreaterThan(behind('plaster')?.height ?? 0)
  })

  describe.each([
    ['top', []],
    // Between the furniture and the wall in front, all that is left of this floor are thin strips.
    ['isometric', ['Despacho del jefe']],
  ] as const)('in Brisa Norte, from the %s view', (view, without) => {
    const [floor] = brisaNorte.plan.floors
    if (!floor) throw new Error('sin planta')
    const isFigure = ({ piece }: { piece: string }) => piece.startsWith('avatar.')
    const footprints = footprintsOf({
      ...floor,
      objects: floor.objects.filter((each) => !isFigure(each)),
    })
    const started = performance.now()
    const names = floor.rooms.map((room) => {
      const long = room.name.length * 0.52
      const [one, two] = [
        { w: long, d: 1.9, weight: 1 },
        { w: long * 0.6, d: 2.9, weight: 0.95 },
      ]
      const short = [one, two].map((b) => ({ ...b, d: b.d - 0.75, weight: b.weight * 0.8 }))
      const blocks = [one, two, ...short].flatMap((b) => [
        b,
        { w: b.d, d: b.w, weight: b.weight * 0.85 },
      ])
      return { name: room.name, spot: placeLettering(room, floor, footprints, blocks, view) }
    })
    const spent = performance.now() - started

    it('finds room for the names, and quickly', () => {
      expect(spent).toBeLessThan(400)
      expect(names.filter(({ spot }) => !spot).map(({ name }) => name)).toEqual(without)
    })

    it('paints them where neither the furniture nor whoever sits at it covers a letter', () => {
      const seated = floor.objects.filter(isFigure).map(({ id, position }) => ({
        object: { id },
        x: position.x * TILE_METERS,
        z: position.z * TILE_METERS,
        ...{ rotation: 0, w: 0.5, d: 0.5, bottom: 0, top: 1.35 },
      }))
      const covered = names.flatMap(({ name, spot }) => {
        if (!spot) return []
        const hiding = [...footprints, ...seated].filter((thing) => {
          for (let across = 0; across <= 1; across += 0.05) {
            for (let along = 0; along <= 1; along += 0.1) {
              const [x, z] = [spot.x + spot.w * across, spot.z + spot.d * along]
              if (hit({ x, z, towards: towards(VIEW_ANGLES[view]) }, thing) !== null) return true
            }
          }
          return false
        })
        return hiding.map(({ object: { id } }) => `${name}: ${id}`)
      })
      expect(covered).toEqual([])
    })
  })
})
