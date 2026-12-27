import { BufferAttribute, BufferGeometry } from 'three'
import type { FloorPoint } from './world.ts'

/** A line drawn on the floor, with a width in metres and square corners. */
export function ribbon(
  lines: readonly (readonly FloorPoint[])[],
  width: number,
  { closed = false, y = 0 }: { closed?: boolean; y?: number } = {},
): BufferGeometry {
  const positions: number[] = []
  const indices: number[] = []
  for (const line of lines) {
    const first = positions.length / 3
    line.forEach((point, i) => {
      const before = line[i - 1] ?? (closed ? line.at(-1) : undefined)
      const after = line[i + 1] ?? (closed ? line[0] : undefined)
      const into = side(before ?? point, before ? point : (after ?? point))
      const out = side(after ? point : (before ?? point), after ?? point)
      // The corner of both edges: further out the sharper the turn is.
      const scale = width / (1 + into.x * out.x + into.z * out.z)
      const [dx, dz] = [((into.x + out.x) * scale) / 2, ((into.z + out.z) * scale) / 2]
      positions.push(point.x + dx, y, point.z + dz, point.x - dx, y, point.z - dz)
    })
    const pieces = closed ? line.length : line.length - 1
    for (let i = 0; i < pieces; i++) {
      const [a, b] = [first + 2 * i, first + 2 * ((i + 1) % line.length)]
      indices.push(a, a + 1, b, b, a + 1, b + 1)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute(
    'normal',
    new BufferAttribute(
      Float32Array.from({ length: positions.length }, (_, i) => (i % 3 === 1 ? 1 : 0)),
      3,
    ),
  )
  geometry.setIndex(indices)
  return geometry
}

/** The left hand of someone who walks from one point to the other. */
function side(from: FloorPoint, to: FloorPoint): FloorPoint {
  const [dx, dz] = [to.x - from.x, to.z - from.z]
  const length = Math.hypot(dx, dz) || 1
  return { x: dz / length, z: -dx / length }
}

/** Points along the arc that goes from one end to the other around a centre, by the short way. */
export function arc(
  center: FloorPoint,
  from: FloorPoint,
  to: FloorPoint,
  steps = 14,
): FloorPoint[] {
  const radius = Math.hypot(from.x - center.x, from.z - center.z)
  const start = Math.atan2(from.z - center.z, from.x - center.x)
  let sweep = Math.atan2(to.z - center.z, to.x - center.x) - start
  if (sweep > Math.PI) sweep -= 2 * Math.PI
  if (sweep < -Math.PI) sweep += 2 * Math.PI
  return Array.from({ length: steps + 1 }, (_, i) => {
    const angle = start + (sweep * i) / steps
    return { x: center.x + radius * Math.cos(angle), z: center.z + radius * Math.sin(angle) }
  })
}
