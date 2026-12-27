import { describe, expect, it } from 'vitest'
import { CUT_HEIGHT, doorLeaves, type WallPart, wallParts } from '../src/geometry/walls.ts'
import { door, floorOf, room, wall, windowAt } from './floors.ts'

/** The camera of the isometric view looks from the front right corner. */
const FRONT_RIGHT = { x: 1, z: 1 }

const span = (part: WallPart) => {
  const [w, d] = part.alongX ? [part.length, part.thickness] : [part.thickness, part.length]
  return { x0: part.x - w / 2, x1: part.x + w / 2, z0: part.z - d / 2, z1: part.z + d / 2 }
}
const covers = (parts: WallPart[], x: number, z: number) =>
  parts.filter((part) => {
    const { x0, x1, z0, z1 } = span(part)
    return x > x0 && x < x1 && z > z0 && z < z1
  }).length

describe('corners', () => {
  it('fills an outer corner once: no notch and nothing drawn twice', () => {
    const parts = wallParts(
      floorOf({ walls: [wall('norte', [0, 0], [10, 0]), wall('oeste', [0, 0], [0, 10])] }),
      FRONT_RIGHT,
    )
    for (const [x, z] of [
      [-0.05, -0.05],
      [0.05, -0.05],
      [-0.05, 0.05],
      [0.05, 0.05],
    ] as const) {
      expect(covers(parts, x, z), `${x}, ${z}`).toBe(1)
    }
  })

  it('stops a wall at the face of the one it runs into', () => {
    const [tee] = wallParts(
      floorOf({ walls: [wall('tabique', [5, 0], [5, 10]), wall('norte', [0, 0], [10, 0])] }),
      FRONT_RIGHT,
    )
    expect(tee && span(tee).z0).toBeCloseTo(0.1)
  })

  it('never puts glass inside a solid wall', () => {
    const parts = wallParts(
      floorOf({
        walls: [
          wall('vidrio', [0, 0], [10, 0], { material: 'glass', thicknessMeters: 0.06 }),
          wall('oeste', [0, 0], [0, 10]),
        ],
      }),
      FRONT_RIGHT,
    )
    const glass = parts.find((part) => part.material === 'glass')
    expect(glass && span(glass).x0).toBeCloseTo(0.1)
  })
})

describe('what stands between the camera and the rooms', () => {
  const around = [
    wall('norte', [0, 0], [10, 0]),
    wall('este', [10, 0], [10, 10]),
    wall('sur', [0, 10], [10, 10]),
    wall('oeste', [0, 0], [0, 10]),
  ]
  const sides = (toCamera: { x: number; z: number }) =>
    Object.fromEntries(
      wallParts(floorOf({ rooms: [room('sala', [0, 0, 10, 10])], walls: around }), toCamera).map(
        (part) => [part.wallId, part.side],
      ),
    )

  it('lowers the walls in front and keeps the ones behind', () => {
    expect(sides(FRONT_RIGHT)).toEqual({
      norte: 'back',
      oeste: 'back',
      este: 'front',
      sur: 'front',
    })
  })

  it('follows the camera when it looks from the opposite corner', () => {
    expect(sides({ x: -1, z: -1 })).toEqual({
      norte: 'front',
      oeste: 'front',
      este: 'back',
      sur: 'back',
    })
  })

  it('tells apart the stretches of one long wall', () => {
    const parts = wallParts(
      floorOf({
        rooms: [room('fondo', [0, 0, 20, 10]), room('delante', [0, 10, 8, 10])],
        walls: [wall('larga', [0, 10], [20, 10])],
      }),
      FRONT_RIGHT,
    )
    expect(parts.map((part) => [part.side, part.length])).toEqual([
      ['inner', 4],
      ['front', 6],
    ])
    expect(parts.map((part) => part.top)).toEqual([CUT_HEIGHT.inner, CUT_HEIGHT.front])
  })
})

describe('openings', () => {
  const withOpening = (opening: ReturnType<typeof door>, toCamera = { x: -1, z: 1 }) =>
    wallParts(
      floorOf({
        rooms: [room('sala', [0, 0, 10, 10])],
        walls: [wall('norte', [0, 0], [10, 0], { openings: [opening] })],
      }),
      toCamera,
    )

  it('leaves a hole for a door, from the floor up to the cut', () => {
    const parts = withOpening(door(2))
    expect(covers(parts, 2.4, 0)).toBe(0)
    expect(covers(parts, 1.9, 0)).toBe(1)
    expect(covers(parts, 3, 0)).toBe(1)
  })

  it('leaves doors and gaps open and windows closed when one wall has all of them', () => {
    const wallWithAll = wall('w', [0, 0], [20, 0], {
      openings: [
        { kind: 'gap', id: 'g', offsetMeters: 6, widthMeters: 1, source: 'manual' },
        windowAt(3),
        door(1),
      ],
    })
    const onTheFloor = wallParts(floorOf({ walls: [wallWithAll] }), FRONT_RIGHT)
      .filter(({ bottom }) => bottom === 0)
      .map(({ x, length }): [number, number] => [x - length / 2, x + length / 2])
      .sort(([a], [b]) => a - b)
    const stretches: [number, number][] = []
    for (const [from, to] of onTheFloor) {
      const last = stretches.at(-1)
      if (last && from - last[1] < 0.001) last[1] = to
      else stretches.push([from, to])
    }
    expect(stretches.flat().map((meters) => Math.round(meters * 100) / 100)).toEqual([
      0, 1, 1.9, 6, 7, 10,
    ])
  })

  it('keeps the wall under a window and puts glass above it, up to the cut', () => {
    const inWindow = withOpening(windowAt(2)).filter((part) => part.openingId === 'v2')
    expect(inWindow.map(({ kind, bottom, top }) => ({ kind, bottom, top }))).toEqual([
      { kind: 'sill', bottom: 0, top: 0.8 },
      { kind: 'pane', bottom: 0.8, top: CUT_HEIGHT.back },
    ])
  })

  it('closes the wall above a low window', () => {
    const inWindow = withOpening(windowAt(2, { sillMeters: 0.3, heightMeters: 0.4 }))
    expect(inWindow.filter((part) => part.openingId).map((part) => part.kind)).toEqual([
      'sill',
      'pane',
      'lintel',
    ])
  })

  it('still marks a window where the wall is cut below it', () => {
    const inWindow = withOpening(windowAt(2), { x: 1, z: -1 }).filter((part) => part.openingId)
    expect(inWindow).toMatchObject([{ kind: 'sill', side: 'front', top: CUT_HEIGHT.front }])
  })
})

describe('doorLeaves', () => {
  const leavesOf = (extra: Parameters<typeof door>[1], a = 0, b = 10) =>
    doorLeaves(
      floorOf({ walls: [wall('w', [a, 0], [b, 0], { openings: [door(1, extra)] })] }),
      FRONT_RIGHT,
    )

  it('hangs from its hinge and opens to the side the plan says', () => {
    const [right] = leavesOf({})
    expect(right).toMatchObject({ hinge: { x: 1, z: 0 }, width: 0.9 })
    // Walking towards +x, the right hand is on +z.
    expect(right?.open.z).toBeGreaterThan(0.8)
    expect(leavesOf({ opensTo: 'left' } as never)[0]?.open.z).toBeLessThan(-0.8)
    expect(leavesOf({ hinge: 'end' } as never)[0]?.hinge.x).toBeCloseTo(1.9)
  })

  it('turns with the wall: the same door in a wall drawn the other way round', () => {
    const [leaf] = leavesOf({}, 10, 0)
    expect(leaf?.hinge.x).toBeCloseTo(4)
    expect(leaf?.open.z).toBeLessThan(-0.8)
  })

  it('is folded back against its wall when it would close the corridor', () => {
    const corridor = (width: number) =>
      doorLeaves(
        floorOf({
          walls: [
            wall('w', [0, 0], [10, 0], { openings: [door(2)] }),
            wall('de-enfrente', [0, width], [10, width]),
          ],
        }),
        FRONT_RIGHT,
      )[0]
    const [narrow, wide] = [corridor(2), corridor(4)]
    expect(narrow?.open.z).toBeLessThan(0.25)
    expect(narrow?.open.x).toBeLessThan(1.2)
    expect(wide?.open.z).toBeGreaterThan(0.8)
  })

  it('has two leaves when it is double', () => {
    const leaves = leavesOf({ leaf: 'double', widthMeters: 1.6 } as never)
    expect(leaves.map((leaf) => [leaf.hinge.x, leaf.width])).toEqual([
      [1, 0.8],
      [2.6, 0.8],
    ])
  })
})
