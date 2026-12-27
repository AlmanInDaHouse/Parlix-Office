import type { FloorPoint } from '../geometry/world.ts'
import { cellAt, centerOf, FIGURE_RADIUS, type NavGrid, roomInCell } from './grid.ts'

/** Two figures standing do not get closer than this. */
const APART = 0.62
const SEARCH = 2.4

/**
 * The free place nearest to the one that is wanted. The search spreads from `host` over the floor: it
 * goes around furniture but not through walls, so nobody visits from the room next door. With
 * `regions`, only places that can be walked to from there.
 */
export function standAt(
  grid: NavGrid,
  wanted: FloorPoint,
  taken: readonly FloorPoint[],
  host: FloorPoint = wanted,
  regions: ReadonlySet<number> | null = null,
): FloorPoint | null {
  const start = cellAt(grid, host)
  const goal = cellAt(grid, wanted)
  const reach = Math.ceil(SEARCH / grid.cell)
  const seen = new Set([start.row * grid.columns + start.column])
  const edge = [start]
  let best: { away: number; at: FloorPoint } | null = null

  for (let i = 0; i < edge.length; i++) {
    const { column, row } = edge[i] as { column: number; row: number }
    const isWanted = column === goal.column && row === goal.row
    const at = isWanted ? wanted : centerOf(grid, column, row)
    const away = Math.hypot(at.x - wanted.x, at.z - wanted.z)
    if (
      (!best || away < best.away) &&
      roomInCell(grid, grid.clearance, column, row) >= FIGURE_RADIUS &&
      (!regions || regions.has(roomInCell(grid, grid.region, column, row))) &&
      taken.every((other) => Math.hypot(other.x - at.x, other.z - at.z) >= APART)
    ) {
      best = { away, at }
    }
    for (const [dx, dz] of STEPS) {
      const next = { column: column + dx, row: row + dz }
      const index = next.row * grid.columns + next.column
      const isFar =
        Math.abs(next.column - start.column) > reach || Math.abs(next.row - start.row) > reach
      if (isFar || seen.has(index) || roomInCell(grid, grid.indoors, next.column, next.row) === 0) {
        continue
      }
      seen.add(index)
      edge.push(next)
    }
  }
  return best?.at ?? null
}

/** The parts of the floor that whoever is at this point, sitting or standing, can walk to. */
export function regionsFrom(grid: NavGrid, from: FloorPoint): Set<number> {
  const regions = new Set<number>()
  const start = cellAt(grid, from)
  const here = roomInCell(grid, grid.region, start.column, start.row)
  if (here > 0) return regions.add(here)
  const reach = Math.ceil(0.75 / grid.cell)
  for (let row = start.row - reach; row <= start.row + reach; row++) {
    for (let column = start.column - reach; column <= start.column + reach; column++) {
      const region = roomInCell(grid, grid.region, column, row)
      if (region > 0) regions.add(region)
    }
  }
  return regions
}

const STEPS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const
