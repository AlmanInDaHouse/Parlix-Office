import { Box3, type BufferGeometry, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { limitsFor } from '../src/camera/rig.ts'
import type { WorldBounds } from '../src/geometry/world.ts'
import {
  board,
  disc,
  lathe,
  outline,
  pad,
  pipe,
  prism,
  sheet,
  sidesOf,
  softBox,
} from '../src/pieces/bodies.ts'

const cornersOf = (geometry: BufferGeometry) => {
  const position = geometry.getAttribute('position')
  return Array.from({ length: position.count }, (_, i) =>
    new Vector3().fromBufferAttribute(position, i),
  )
}
const trianglesOf = (geometry: BufferGeometry) => {
  const corners = cornersOf(geometry)
  const index = [...(geometry.index?.array ?? [])]
  return Array.from({ length: index.length / 3 }, (_, i) =>
    index.slice(3 * i, 3 * i + 3).map((corner) => corners[corner] ?? new Vector3()),
  ) as [Vector3, Vector3, Vector3][]
}
/** Of a closed body whose triangles look out. If some look in, or there is a hole, it does not add up. */
const volumeOf = (geometry: BufferGeometry) =>
  trianglesOf(geometry).reduce((sum, [a, b, c]) => sum + a.dot(b.clone().cross(c)) / 6, 0)
const sizeOf = (geometry: BufferGeometry) =>
  new Box3().setFromPoints(cornersOf(geometry)).getSize(new Vector3()).toArray()
/** The sides of a closed body, each one shared by two triangles that walk it in opposite senses. */
const openEdgesOf = (geometry: BufferGeometry) => {
  const name = ({ x, y, z }: Vector3) =>
    [x, y, z].map((v) => (Math.round(v * 1e5) + 0).toString()).join()
  const open = new Map<string, number>()
  for (const [a, b, c] of trianglesOf(geometry)) {
    const [p, q, r] = [name(a), name(b), name(c)]
    if (p === q || q === r || r === p) continue
    for (const [from, to] of [
      [p, q],
      [q, r],
      [r, p],
    ] as const) {
      const isSame = from < to
      const key = isSame ? `${from} ${to}` : `${to} ${from}`
      open.set(key, (open.get(key) ?? 0) + (isSame ? 1 : -1))
    }
  }
  return [...open.values()].filter((count) => count !== 0).length
}
/** Every corner looks to the same side as the triangles it belongs to. */
const looksOut = (geometry: BufferGeometry) => {
  const normal = geometry.getAttribute('normal')
  const index = [...(geometry.index?.array ?? [])]
  return trianglesOf(geometry).every(([a, b, c], i) => {
    const face = b.clone().sub(a).cross(c.clone().sub(a))
    if (face.length() < 1e-9) return true
    return index
      .slice(3 * i, 3 * i + 3)
      .every((corner) => new Vector3().fromBufferAttribute(normal, corner).dot(face) > 0)
  })
}
const close = (values: number[]) => values.map((value) => expect.closeTo(value, 2))

const L = outline([
  [0.8, -0.8],
  [0.8, 0.8],
  [-0.8, 0.8],
  [-0.8, 0],
  [0, 0, 0.25],
  [0, -0.8],
])

describe('the bodies that pieces are made of', () => {
  const bodies: [string, BufferGeometry, volume: number, size: number[]][] = [
    ['a board', prism(board(1.6, 0.8, 0), 0.7, 0.74), 1.6 * 0.8 * 0.04, [1.6, 0.04, 0.8]],
    ['a round board', prism(disc(0.6, 90), 0, 0.03), Math.PI * 0.36 * 0.03, [1.2, 0.03, 1.2]],
    ['a corner desk', prism(L, 0, 0.03), (1.92 + 0.0104) * 0.03, [1.6, 0.03, 1.6]],
    [
      'the same, drawn the other way round',
      prism([...L].reverse(), 0, 0.03),
      (1.92 + 0.0104) * 0.03,
      [1.6, 0.03, 1.6],
    ],
    [
      'a box with its edges cut',
      softBox([1, 0.6, 0.4], 0.1),
      0.24 - 2 * 0.01 * (0.8 + 0.4 + 0.2) - (20 / 3) * 0.001,
      [1, 0.6, 0.4],
    ],
    [
      'a box with its edges rounded',
      softBox([1, 0.6, 0.4], 0.1, 6),
      0.24 - (4 - Math.PI) * 0.01 * (0.8 + 0.4 + 0.2) - (8 - (4 * Math.PI) / 3) * 0.001,
      [1, 0.6, 0.4],
    ],
    [
      'a drum',
      lathe(
        [
          [0, 0],
          [0.2, 0],
          [0.2, 0.5],
          [0, 0.5],
        ],
        90,
      ),
      Math.PI * 0.04 * 0.5,
      [0.4, 0.5, 0.4],
    ],
    [
      'a pot, with its inside',
      lathe(
        [
          [0, 0],
          [0.2, 0],
          [0.2, 0.3],
          [0.18, 0.3],
          [0.18, 0.1],
          [0, 0.1],
        ],
        90,
      ),
      Math.PI * (0.04 * 0.1 + (0.04 - 0.0324) * 0.2),
      [0.4, 0.3, 0.4],
    ],
    [
      'a straight pipe',
      pipe(
        [
          [0, 0, 0],
          [0, 1, 0],
        ],
        0.02,
        { sides: 60 },
      ),
      Math.PI * 0.0004,
      [0.04, 1, 0.04],
    ],
    [
      'a bent one',
      pipe(
        [
          [0, 0, 0],
          [0, 0.5, 0],
          [0, 0.5, 0.5],
        ],
        0.02,
        { sides: 60, bend: 0.1 },
      ),
      Math.PI * 0.0004 * 0.94,
      [0.04, 0.52, 0.52],
    ],
    [
      'a ring',
      pipe(
        [
          [-0.2, 0, -0.2],
          [0.2, 0, -0.2],
          [0.2, 0, 0.2],
          [-0.2, 0, 0.2],
        ],
        0.01,
        {
          sides: 40,
          bend: 0.2,
          isClosed: true,
        },
      ),
      Math.PI * 0.0001 * 1.3,
      [0.42, 0.02, 0.42],
    ],
    ['a sheet', sheet((u, v) => [u, v * 0.5, 0], 0.02), 0.01, [1, 0.5, 0.02]],
    ['a cushion', pad(0.5, 0.4, 0.1), 0.5 * 0.4 * 0.1 * 0.75, [0.5, 0.4, 0.1]],
  ]

  it.each(bodies)('%s has its measures', (_name, geometry, volume, size) => {
    expect(sizeOf(geometry)).toEqual(close(size))
    expect(volumeOf(geometry) / volume).toBeGreaterThan(0.9)
    expect(volumeOf(geometry) / volume).toBeLessThan(1.1)
  })

  it.each(bodies)('%s is closed, and all of it looks out', (_name, geometry) => {
    expect(openEdgesOf(geometry)).toBe(0)
    expect(looksOut(geometry)).toBe(true)
  })

  it('draws something round with the sides it takes not to notice them, and no more', () => {
    const bounds: WorldBounds = { center: [0, 0], width: 22, depth: 15, areas: [] }
    const { maxZoom } = limitsFor(bounds, { width: 1440, height: 900 })
    for (const radius of [0.001, 0.01, 0.03, 0.08, 0.15, 0.3, 0.6, 1.2]) {
      const sides = sidesOf(radius)
      /** In pixels, from as near as one can get. */
      const missing = (count: number) => radius * (1 - Math.cos(Math.PI / count)) * maxZoom
      expect(missing(sides), `${radius}`).toBeLessThan(0.5)
      if (sides > 8) expect(missing(sides - 4), `${radius}`).toBeGreaterThan(0.4)
      expect(sizeOf(prism(disc(radius), 0, 1))).toEqual([
        expect.closeTo(2 * radius),
        1,
        expect.closeTo(2 * radius),
      ])
    }
  })

  it('bends a cushion where it is told, and narrows it towards the top', () => {
    const back = pad(0.5, 0.5, 0.04, {
      bow: (x) => 0.05 * x * x,
      taper: (y) => 1 - 0.2 * Math.max(0, y),
    })
    const corners = cornersOf(back)
    const near = (x: number, y: number) =>
      corners.filter((p) => Math.abs(p.x - x) < 0.04 && Math.abs(p.y - y) < 0.04)
    expect(Math.max(...near(0.24, 0).map(({ z }) => z))).toBeGreaterThan(0.035)
    expect(Math.max(...near(0, 0).map(({ z }) => z))).toBeCloseTo(0.02, 2)
    const top = corners.filter(({ y }) => y > 0.24)
    expect(Math.max(...top.map(({ x }) => x))).toBeLessThan(0.21)
  })
})
