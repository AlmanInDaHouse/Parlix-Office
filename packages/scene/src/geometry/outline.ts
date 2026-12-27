import type { GridRect } from '@office/contracts'
import { type FloorPoint, toWorld } from './world.ts'

/**
 * The edge around a group of rectangles, in metres: one closed loop per separate part and per hole.
 * With `grow`, that many metres further out. Rooms in L have to look like one room, not like two.
 */
export function outlineOf(rects: readonly GridRect[], grow = 0): FloorPoint[][] {
  const cells = new Set<string>()
  for (const { x, z, w, d } of rects) {
    for (let i = x; i < x + w; i++) for (let j = z; j < z + d; j++) cells.add(`${i},${j}`)
  }
  const filled = (x: number, z: number) => cells.has(`${x},${z}`)

  // Every edge between a tile inside and one outside, walked with the inside on the right hand.
  const next = new Map<string, FloorPoint[]>()
  const edge = (x: number, z: number, toX: number, toZ: number) => {
    const key = `${x},${z}`
    next.set(key, [...(next.get(key) ?? []), { x: toX, z: toZ }])
  }
  for (const cell of cells) {
    const [x = 0, z = 0] = cell.split(',').map(Number)
    if (!filled(x, z - 1)) edge(x, z, x + 1, z)
    if (!filled(x + 1, z)) edge(x + 1, z, x + 1, z + 1)
    if (!filled(x, z + 1)) edge(x + 1, z + 1, x, z + 1)
    if (!filled(x - 1, z)) edge(x, z + 1, x, z)
  }

  const loops: FloorPoint[][] = []
  for (const [start, exits] of next) {
    while (exits.length > 0) {
      const [x = 0, z = 0] = start.split(',').map(Number)
      loops.push(walkLoop({ x, z }, next).map(({ x, z }) => ({ x: toWorld(x), z: toWorld(z) })))
    }
  }
  return grow === 0 ? loops : loops.map((loop) => growLoop(loop, grow))
}

/** Follows the edges until it is back, and keeps only the corners. */
function walkLoop(start: FloorPoint, next: Map<string, FloorPoint[]>): FloorPoint[] {
  const corners: FloorPoint[] = []
  let at = start
  let heading: FloorPoint | null = null
  do {
    const exits = next.get(`${at.x},${at.z}`) ?? []
    const to = exits.splice(exitOf(at, heading, exits), 1)[0]
    if (!to) break
    const step: FloorPoint = { x: to.x - at.x, z: to.z - at.z }
    if (!heading || step.x !== heading.x || step.z !== heading.z) corners.push(at)
    heading = step
    at = to
  } while (at.x !== start.x || at.z !== start.z)
  // The first point is a corner only if the last stretch arrives from another direction.
  const [first, second] = corners
  if (first && second && heading) {
    const goesOn =
      Math.sign(second.x - first.x) === heading.x && Math.sign(second.z - first.z) === heading.z
    if (goesOn) corners.shift()
  }
  return corners
}

/** Two exits only happen where two parts touch at a corner: turning right keeps them apart. */
function exitOf(at: FloorPoint, heading: FloorPoint | null, exits: readonly FloorPoint[]): number {
  if (!heading) return 0
  const right = exits.findIndex((to) => heading.x * (to.z - at.z) - heading.z * (to.x - at.x) > 0)
  return Math.max(0, right)
}

/** Moves every side outwards. All corners are square, so each one moves the same in both axes. */
function growLoop(loop: FloorPoint[], grow: number): FloorPoint[] {
  const direction = (from: FloorPoint, to: FloorPoint) => ({
    x: Math.sign(to.x - from.x),
    z: Math.sign(to.z - from.z),
  })
  return loop.map((point, index) => {
    const previous = loop.at(index - 1) ?? point
    const following = loop[(index + 1) % loop.length] ?? point
    const [into, out] = [direction(previous, point), direction(point, following)]
    // With the inside on the right hand, the outside is on the left: (z, -x) of the direction.
    return { x: point.x + (into.z + out.z) * grow, z: point.z - (into.x + out.x) * grow }
  })
}
