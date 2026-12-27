import { GLOWS } from '../src/materials/paints.ts'
import type { Drawing } from '../src/pieces/sketch.ts'

/** The triangles of a drawing, one by one, to ask what is seen of it and what touches what. */
export type Point = readonly [x: number, y: number, z: number]
export interface Corner {
  at: Point
  normal: Point
  metalness: number
  /** How much it takes of the colour of the placed object. */
  tint: number
  glow: (typeof GLOWS)[number] | null
}
export interface Face {
  material: string
  corners: [Corner, Corner, Corner]
  area: number
  /** The way it looks to, from the order of its corners. */
  outwards: Point
  /** What it is made of and of which colour, to tell it from another one. */
  look: string
}

const minus = (p: Point, q: Point): Point => [p[0] - q[0], p[1] - q[1], p[2] - q[2]]
const dot = (p: Point, q: Point) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2]
const cross = (p: Point, q: Point): Point => [
  p[1] * q[2] - p[2] * q[1],
  p[2] * q[0] - p[0] * q[2],
  p[0] * q[1] - p[1] * q[0],
]

export function facesOf({ solids }: Drawing): Face[] {
  return solids.flatMap(({ material, geometry }) => {
    const [position, normal, finish, color] = ['position', 'normal', 'finish', 'color'].map(
      (name) => geometry.getAttribute(name),
    )
    const lookOf = (i: number) => {
      const all = [finish, color].flatMap((from) =>
        Array.from({ length: from?.itemSize ?? 0 }, (_, k) => from?.getComponent(i, k)),
      )
      return [material, ...all].join(' ')
    }
    const point = (from: typeof position, i: number): Point => [
      from?.getX(i) ?? Number.NaN,
      from?.getY(i) ?? Number.NaN,
      from?.getZ(i) ?? Number.NaN,
    ]
    const index = [...(geometry.index?.array ?? [])]
    return Array.from({ length: index.length / 3 }, (_, k): Face => {
      const corners = index.slice(3 * k, 3 * k + 3).map(
        (i): Corner => ({
          at: point(position, i),
          normal: point(normal, i),
          metalness: finish?.getY(i) ?? 0,
          tint: finish?.getZ(i) ?? 0,
          glow: GLOWS[Math.round((finish?.getW(i) ?? 0) * 255) - 1] ?? null,
        }),
      ) as Face['corners']
      const [a, b, c] = corners.map((corner) => corner.at) as [Point, Point, Point]
      const out = cross(minus(b, a), minus(c, a))
      const long = Math.hypot(...out)
      const outwards: Point = [out[0] / long, out[1] / long, out[2] / long]
      return { material, corners, area: long / 2, outwards, look: lookOf(index[3 * k] ?? 0) }
    })
  })
}

/**
 * The first thing that somebody finds coming from outside along an axis, at a point of the other two.
 * Null when there is nothing there.
 */
export function firstAlong(
  faces: readonly Face[],
  axis: 0 | 1 | 2,
  sense: 1 | -1,
  p: number,
  q: number,
) {
  const [i, j] = ([0, 1, 2] as const).filter((other) => other !== axis) as [0 | 1 | 2, 0 | 1 | 2]
  let nearest: { value: number; face: Face } | null = null
  for (const face of faces) {
    const [a, b, c] = face.corners.map((corner) => corner.at) as [Point, Point, Point]
    const area = (b[i] - a[i]) * (c[j] - a[j]) - (c[i] - a[i]) * (b[j] - a[j])
    if (Math.abs(area) < 1e-12) continue
    const s = ((p - a[i]) * (c[j] - a[j]) - (c[i] - a[i]) * (q - a[j])) / area
    const t = ((b[i] - a[i]) * (q - a[j]) - (p - a[i]) * (b[j] - a[j])) / area
    if (s < 0 || t < 0 || s + t > 1) continue
    const value = a[axis] + s * (b[axis] - a[axis]) + t * (c[axis] - a[axis])
    if (nearest === null || sense * value > sense * nearest.value) nearest = { value, face }
  }
  return nearest
}
/** Less than this between two faces, and they are in the same place. */
const SAME = 1e-4

/** Two triangles of the same plane are one over the other unless a side of one of them parts them. */
const isOver = (one: Face, other: Face) =>
  [[one, other] as const, [other, one] as const].every(
    ([{ corners, outwards }, { corners: others }]) =>
      corners.every(({ at }, i) => {
        const out = cross(minus(corners[(i + 1) % 3]?.at ?? at, at), outwards)
        return others.some((corner) => dot(out, minus(corner.at, at)) < -SAME * Math.hypot(...out))
      }),
  )

/**
 * Faces of two colours in the same place. The graphics card does not know which one is in front, and
 * mixes them in stripes that move with the camera.
 */
export function fightsOf(faces: readonly Face[]): string[] {
  const planes = faces
    .filter(({ area }) => area > 1e-8)
    .map((face) => ({ face, away: dot(face.outwards, face.corners[0].at) }))
    .sort((one, other) => one.away - other.away)
  const found = new Set<string>()
  planes.forEach(({ face, away }, i) => {
    for (const { face: other, away: further } of planes.slice(i + 1)) {
      if (further - away > SAME) break
      const isAlike = face.look === other.look || dot(face.outwards, other.outwards) < 0.9999
      if (isAlike || !isOver(face, other)) continue
      const where = face.corners[0].at.map((value) => value.toFixed(3)).join(', ')
      found.add(`${face.material} y ${other.material} en ${where}`)
    }
  })
  return [...found]
}

/** How high the first thing is that somebody finds coming from above. */
export const topAt = (faces: readonly Face[], x: number, z: number) =>
  firstAlong(faces, 1, 1, x, z)?.value ?? null
