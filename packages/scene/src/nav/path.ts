import type { FloorPoint } from '../geometry/world.ts'
import { COMFORT, cellAt, centerOf, FIGURE_RADIUS, type NavGrid, roomInCell } from './grid.ts'

/** Around a seat one can go over it: that is how one gets up and sits down. */
const SEAT_REACH = 0.75
/** Meanwhile one also gets closer to the wall behind than when walking past it. */
const SQUEEZE = 0.1
/** Just enough to pass. A hair more, because in 32 bits 0.24 is a hair less than 0.24. */
const ENOUGH = FIGURE_RADIUS + 1e-4
/** Going along a wall costs this much more than walking down the middle. */
const NARROW = 1.6

/** The eight neighbours of a cell. The last four are diagonals. */
const ASIDE = [1, -1, 0, 0, 1, 1, -1, -1]
const AHEAD = [0, 0, 1, -1, 1, -1, 1, -1]

/** How much room there is in each cell for someone whose way starts or ends at these points. */
function roomFor(grid: NavGrid, ends: readonly FloorPoint[]): Float32Array {
  const { cell, columns, rows, clearance, clearanceOverSeats } = grid
  let room = clearance
  for (const seat of ends) {
    const { column, row } = cellAt(grid, seat)
    // Seats only open for whoever leaves one or arrives at one.
    if (roomInCell(grid, clearance, column, row) >= FIGURE_RADIUS) continue
    if (room === clearance) room = clearance.slice()
    const reach = Math.ceil(SEAT_REACH / cell)
    for (let z = Math.max(0, row - reach); z <= Math.min(rows - 1, row + reach); z++) {
      for (let x = Math.max(0, column - reach); x <= Math.min(columns - 1, column + reach); x++) {
        const index = z * columns + x
        const over = clearanceOverSeats[index] ?? 0
        const center = centerOf(grid, x, z)
        const isNear = Math.hypot(center.x - seat.x, center.z - seat.z) < SEAT_REACH
        if (isNear && over >= SQUEEZE) {
          room[index] = Math.max(room[index] ?? 0, over, ENOUGH)
        }
      }
    }
  }
  return room
}

/**
 * The way from one point to another, as the corners where it turns, both ends included. Null when
 * there is none: then nobody walks, because going through a wall would be a lie.
 */
export function findPath(grid: NavGrid, from: FloorPoint, to: FloorPoint): FloorPoint[] | null {
  const { columns, rows } = grid
  const [start, goal] = [cellAt(grid, from), cellAt(grid, to)]
  const room = roomFor(grid, [from, to])
  if (roomInCell(grid, room, start.column, start.row) < FIGURE_RADIUS) return null
  if (roomInCell(grid, room, goal.column, goal.row) < FIGURE_RADIUS) return null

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
    const spent = cost[index] as number
    for (let side = 0; side < 8; side++) {
      const dx = ASIDE[side] as number
      const dz = AHEAD[side] as number
      const x = column + dx
      const z = row + dz
      if (x < 0 || z < 0 || x >= columns || z >= rows) continue
      const next = z * columns + x
      const free = room[next] as number
      if (free < FIGURE_RADIUS || closed[next]) continue
      // Never across the corner of something.
      const isDiagonal = side > 3
      if (isDiagonal && (room[index + dx] as number) < FIGURE_RADIUS) continue
      if (isDiagonal && (room[index + dz * columns] as number) < FIGURE_RADIUS) continue
      const step = (isDiagonal ? Math.SQRT2 : 1) * (1 + (NARROW * (COMFORT - free)) / COMFORT)
      if (spent + step >= (cost[next] as number)) continue
      cost[next] = spent + step
      cameFrom[next] = index
      const awayX = Math.abs(x - goal.column)
      const awayZ = Math.abs(z - goal.row)
      const guess = Math.max(awayX, awayZ) + (Math.SQRT2 - 1) * Math.min(awayX, awayZ)
      queue.push(next, spent + step + guess)
    }
  }
  if (startIndex !== goalIndex && cameFrom[goalIndex] === -1) return null

  const path: FloorPoint[] = [to]
  for (let index = cameFrom[goalIndex] ?? -1; index !== -1 && index !== startIndex; ) {
    path.push(centerOf(grid, index % columns, Math.floor(index / columns)))
    index = cameFrom[index] ?? -1
  }
  path.push(from)
  return straighten(path.reverse(), grid, room)
}

/** Pulls the thread: keeps only the corners that are needed, without getting closer to anything. */
function straighten(
  path: readonly FloorPoint[],
  { cell, columns, minX, minZ }: NavGrid,
  room: Float32Array,
): FloorPoint[] {
  const roomAt = (x: number, z: number) =>
    room[Math.floor((z - minZ) / cell) * columns + Math.floor((x - minX) / cell)] ?? 0
  const rooms = path.map(({ x, z }) => roomAt(x, z))
  const isClear = (a: FloorPoint, b: FloorPoint, needed: number) => {
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (cell / 2))
    for (let step = 1; step < steps; step++) {
      const t = step / steps
      if (roomAt(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t) < needed) return false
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
