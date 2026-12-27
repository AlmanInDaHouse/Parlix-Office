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
}

export function facesOf({ solids }: Drawing): Face[] {
  return solids.flatMap(({ material, geometry }) => {
    const [position, normal, finish] = ['position', 'normal', 'finish'].map((name) =>
      geometry.getAttribute(name),
    )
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
      const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
      const [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
      const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
      return { material, corners, area }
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
/** How high the first thing is that somebody finds coming from above. */
export const topAt = (faces: readonly Face[], x: number, z: number) =>
  firstAlong(faces, 1, 1, x, z)?.value ?? null
