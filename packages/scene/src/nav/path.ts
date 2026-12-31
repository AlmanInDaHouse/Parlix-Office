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
/** Leans a little towards the end: a quarter less floor to look at, for ways that look the same. */
const EAGER = 1.1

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
 * What a search writes on, one number for each cell. It is the same one every time: asking for new
 * memory for a whole floor took longer than most searches.
 */
let notes = {
  cost: new Float32Array(0),
  cameFrom: new Int32Array(0),
  closed: new Uint8Array(0),
}

function cleanNotes(cells: number) {
  if (notes.cost.length !== cells) {
    notes = {
      cost: new Float32Array(cells),
      cameFrom: new Int32Array(cells),
      closed: new Uint8Array(cells),
    }
  }
  notes.cost.fill(Number.POSITIVE_INFINITY)
  notes.cameFrom.fill(-1)
  notes.closed.fill(0)
  return notes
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

  const { cost, cameFrom, closed } = cleanNotes(columns * rows)
  const startIndex = start.row * columns + start.column
  const goalIndex = goal.row * columns + goal.column
  /** What is left from a cell to the end, if nothing were in the way. */
  const left = (column: number, row: number) => {
    const awayX = Math.abs(column - goal.column)
    const awayZ = Math.abs(row - goal.row)
    return EAGER * (Math.max(awayX, awayZ) + (Math.SQRT2 - 1) * Math.min(awayX, awayZ))
  }
  const queue = new Queue()
  cost[startIndex] = 0
  queue.push(startIndex, left(start.column, start.row))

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
      queue.push(next, spent + step + left(x, z))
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

/**
 * Pulls the thread: keeps only the corners that are needed, without getting closer to anything. From
 * each one it looks twice as far every time, until it does not see the point, and then comes back to
 * the last one that it does. Trying them all took longer than finding the way.
 */
function straighten(
  path: readonly FloorPoint[],
  { cell, columns, minX, minZ }: NavGrid,
  room: Float32Array,
): FloorPoint[] {
  const roomAt = (x: number, z: number) =>
    room[Math.floor((z - minZ) / cell) * columns + Math.floor((x - minX) / cell)] ?? 0
  const rooms = path.map(({ x, z }) => roomAt(x, z))
  /** In a straight line there is as much room as going around, or enough of it. */
  const sees = (from: number, to: number) => {
    let needed = COMFORT * 0.8
    for (let i = from; i <= to; i++) needed = Math.min(needed, rooms[i] ?? 0)
    needed = Math.max(needed, FIGURE_RADIUS)
    const [a, b] = [path[from] as FloorPoint, path[to] as FloorPoint]
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (cell / 2))
    for (let step = 1; step < steps; step++) {
      const t = step / steps
      if (roomAt(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t) < needed) return false
    }
    return true
  }
  const kept: FloorPoint[] = []
  const last = path.length - 1
  let at = 0
  while (at < last) {
    kept.push(path[at] as FloorPoint)
    let [seen, hidden] = [at + 1, last + 1]
    for (let reach = 2; seen < last && hidden > last; reach *= 2) {
      const next = Math.min(last, at + reach)
      if (sees(at, next)) seen = next
      else hidden = next
    }
    while (hidden - seen > 1 && seen < last) {
      const middle = (seen + hidden) >> 1
      if (sees(at, middle)) seen = middle
      else hidden = middle
    }
    at = seen
  }
  kept.push(path[last] as FloorPoint)
  return kept
}

/** The smallest first, more or less: whatever falls in the same slot goes out in any order. */
class Queue {
  static readonly SLOTS_PER_CELL = 8
  readonly #slots: number[][] = []
  /** The first order that came in is the smallest one there will ever be: nothing gets closer. */
  #first: number | null = null
  #lowest = 0
  size = 0

  push(item: number, order: number) {
    const whole = Math.floor(order * Queue.SLOTS_PER_CELL)
    this.#first ??= whole
    const slot = Math.max(0, whole - this.#first)
    while (this.#slots.length <= slot) this.#slots.push([])
    ;(this.#slots[slot] as number[]).push(item)
    this.#lowest = Math.min(this.#lowest, slot)
    this.size++
  }

  pop(): number {
    while (this.#slots[this.#lowest]?.length === 0) this.#lowest++
    this.size--
    return this.#slots[this.#lowest]?.pop() ?? -1
  }
}
