import type { FloorPoint } from '../geometry/world.ts'

/** How far before a corner one starts to turn. More would cut too close to what is being avoided. */
const TURN = 0.26

/** A path that can be walked by distance, with its corners rounded as a person would take them. */
export class Way {
  readonly length: number
  readonly #points: readonly FloorPoint[]
  readonly #marks: readonly number[]

  constructor(path: readonly FloorPoint[]) {
    this.#points = rounded(path)
    let total = 0
    this.#marks = this.#points.map((point, i) => {
      const before = this.#points[i - 1] ?? point
      total += Math.hypot(point.x - before.x, point.z - before.z)
      return total
    })
    this.length = total
  }

  /** Where one is after so many metres, and which way one looks. */
  at(distance: number): FloorPoint & { heading: number } {
    const next = this.#marks.findIndex((mark) => mark > distance)
    const last = this.#points.length - 1
    const end = next === -1 ? last : Math.max(1, next)
    const [a, b] = [this.#points[end - 1], this.#points[end]]
    if (!a || !b) return { ...(this.#points[0] ?? { x: 0, z: 0 }), heading: 0 }
    const [from, to] = [this.#marks[end - 1] ?? 0, this.#marks[end] ?? 0]
    const t = to > from ? Math.min(1, Math.max(0, (distance - from) / (to - from))) : 1
    return {
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
      heading: Math.atan2(b.x - a.x, b.z - a.z),
    }
  }
}

function rounded(path: readonly FloorPoint[]): FloorPoint[] {
  const points: FloorPoint[] = []
  path.forEach((corner, i) => {
    const [before, after] = [path[i - 1], path[i + 1]]
    if (!before || !after) {
      points.push(corner)
      return
    }
    const towards = (other: FloorPoint) => {
      const far = Math.hypot(other.x - corner.x, other.z - corner.z) || 1e-6
      const step = Math.min(TURN, far / 2) / far
      return {
        x: corner.x + (other.x - corner.x) * step,
        z: corner.z + (other.z - corner.z) * step,
      }
    }
    const [enter, leave] = [towards(before), towards(after)]
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const [p, q, r] = [(1 - t) ** 2, 2 * t * (1 - t), t ** 2]
      points.push({
        x: p * enter.x + q * corner.x + r * leave.x,
        z: p * enter.z + q * corner.z + r * leave.z,
      })
    }
  })
  return points
}
