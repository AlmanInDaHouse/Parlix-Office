import type { FloorPoint } from '../geometry/world.ts'
import { COMFORT, cellAt, centerOf, FIGURE_RADIUS, type NavGrid, roomInCell } from './grid.ts'

/** Around a seat one can go over it: that is how one gets up and sits down. */
const SEAT_REACH = 0.75
/** Meanwhile one also gets closer to the wall behind than when walking past it. */
const SQUEEZE = 0.1
/** Going along a wall costs this much more than walking down the middle. */
const NARROW = 1.6

const SIDES: readonly [dx: number, dz: number, length: number][] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
]

/** How much room there is in a cell for someone whose way starts or ends at these points. */
function roomFor(grid: NavGrid, ends: readonly FloorPoint[]) {
  const { columns, rows, clearance, clearanceOverSeats } = grid
  // Seats only open for whoever leaves one or arrives at one.
  const seats = ends.filter((end) => {
    const { column, row } = cellAt(grid, end)
    return roomInCell(grid, clearance, column, row) < FIGURE_RADIUS
  })
  return (column: number, row: number) => {
    if (column < 0 || row < 0 || column >= columns || row >= rows) return 0
    const index = row * columns + column
    const room = clearance[index] ?? 0
    if (room >= FIGURE_RADIUS || seats.length === 0) return room
    const over = clearanceOverSeats[index] ?? 0
    if (over < SQUEEZE) return room
    const { x, z } = centerOf(grid, column, row)
    const isBySeat = seats.some((seat) => Math.hypot(x - seat.x, z - seat.z) < SEAT_REACH)
    return isBySeat ? Math.max(over, FIGURE_RADIUS) : room
  }
}

/**
 * The way from one point to another, as the corners where it turns, both ends included. Null when
 * there is none: then nobody walks, because going through a wall would be a lie.
 */
export function findPath(grid: NavGrid, from: FloorPoint, to: FloorPoint): FloorPoint[] | null {
  const { columns, rows } = grid
  const [start, goal] = [cellAt(grid, from), cellAt(grid, to)]
  const roomAt = roomFor(grid, [from, to])
  if (roomAt(start.column, start.row) < FIGURE_RADIUS) return null
  if (roomAt(goal.column, goal.row) < FIGURE_RADIUS) return null

  const cost = new Float32Array(columns * rows).fill(Number.POSITIVE_INFINITY)
  const cameFrom = new Int32Array(columns * rows).fill(-1)
  const closed = new Uint8Array(columns * rows)
  const startIndex = start.row * columns + start.column
  const goalIndex = goal.row * columns + goal.column
  const queue = new Queue()
  cost[startIndex] = 0
  queue.push(startIndex, 0)

  while (queue.size > 0) {
    const index = queue.pop()
    if (index === goalIndex) break
    if (closed[index]) continue
    closed[index] = 1
    const column = index % columns
    const row = (index - column) / columns
    const spent = cost[index] ?? 0
    for (const [dx, dz, length] of SIDES) {
      const next = index + dz * columns + dx
      const room = roomAt(column + dx, row + dz)
      if (room < FIGURE_RADIUS || closed[next]) continue
      // Never across the corner of something.
      if (dx !== 0 && dz !== 0) {
        if (roomAt(column + dx, row) < FIGURE_RADIUS) continue
        if (roomAt(column, row + dz) < FIGURE_RADIUS) continue
      }
      const total = spent + length * (1 + (NARROW * (COMFORT - room)) / COMFORT)
      if (total >= (cost[next] ?? 0)) continue
      cost[next] = total
      cameFrom[next] = index
      const [awayX, awayZ] = [Math.abs(column + dx - goal.column), Math.abs(row + dz - goal.row)]
      const guess = Math.max(awayX, awayZ) + (Math.SQRT2 - 1) * Math.min(awayX, awayZ)
      queue.push(next, total + guess)
    }
  }
  if (startIndex !== goalIndex && cameFrom[goalIndex] === -1) return null

  const path: FloorPoint[] = [to]
  for (let index = cameFrom[goalIndex] ?? -1; index !== -1 && index !== startIndex; ) {
    path.push(centerOf(grid, index % columns, Math.floor(index / columns)))
    index = cameFrom[index] ?? -1
  }
  path.push(from)
  return straighten(path.reverse(), grid, (point) => {
    const { column, row } = cellAt(grid, point)
    return roomAt(column, row)
  })
}

/** Pulls the thread: keeps only the corners that are needed, without getting closer to anything. */
function straighten(
  path: readonly FloorPoint[],
  { cell }: NavGrid,
  roomAt: (point: FloorPoint) => number,
): FloorPoint[] {
  const rooms = path.map(roomAt)
  const isClear = (a: FloorPoint, b: FloorPoint, needed: number) => {
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (cell / 2))
    for (let step = 1; step < steps; step++) {
      const t = step / steps
      if (roomAt({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }) < needed) return false
    }
    return true
  }
  const kept: FloorPoint[] = []
  let at = 0
  while (at < path.length) {
    const here = path[at] as FloorPoint
    kept.push(here)
    if (at === path.length - 1) break
    let next = at + 1
    let narrowest = Math.min(rooms[at] ?? 0, rooms[next] ?? 0)
    for (let candidate = at + 2; candidate < path.length; candidate++) {
      narrowest = Math.min(narrowest, rooms[candidate] ?? 0)
      const needed = Math.max(FIGURE_RADIUS, Math.min(narrowest, COMFORT * 0.8))
      if (isClear(here, path[candidate] as FloorPoint, needed)) next = candidate
    }
    at = next
  }
  return kept
}

/** The smallest first: a binary heap over plain arrays. */
class Queue {
  readonly #items: number[] = []
  readonly #order: number[] = []

  get size() {
    return this.#items.length
  }

  push(item: number, order: number) {
    let at = this.#items.length
    while (at > 0) {
      const parent = (at - 1) >> 1
      const above = this.#order[parent] ?? 0
      if (above <= order) break
      this.#items[at] = this.#items[parent] ?? 0
      this.#order[at] = above
      at = parent
    }
    this.#items[at] = item
    this.#order[at] = order
  }

  pop(): number {
    const first = this.#items[0] ?? -1
    const item = this.#items.pop() ?? -1
    const order = this.#order.pop() ?? 0
    const length = this.#items.length
    if (length === 0) return first
    let at = 0
    for (;;) {
      let child = 2 * at + 1
      if (child >= length) break
      if (child + 1 < length && (this.#order[child + 1] ?? 0) < (this.#order[child] ?? 0)) child++
      const below = this.#order[child] ?? 0
      if (below >= order) break
      this.#items[at] = this.#items[child] ?? 0
      this.#order[at] = below
      at = child
    }
    this.#items[at] = item
    this.#order[at] = order
    return first
  }
}
