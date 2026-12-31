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
  // A square of floor with the host in the middle. The cells wait in it in the order they were seen.
  const reach = Math.ceil(SEARCH / grid.cell)
  const side = 2 * reach + 1
  const seen = new Uint8Array(side * side)
  const edge = new Uint16Array(side * side)
  let count = 0
  const see = (across: number, deep: number) => {
    if (across < 0 || deep < 0 || across >= side || deep >= side) return
    const index = deep * side + across
    if (seen[index]) return
    seen[index] = 1
    edge[count++] = index
  }
  see(reach, reach)
  const around = taken.filter(({ x, z }) => Math.hypot(x - host.x, z - host.z) < 2 * SEARCH)
  let best: { away: number; at: FloorPoint } | null = null

  for (let i = 0; i < count; i++) {
    const index = edge[i] as number
    const across = index % side
    const deep = (index - across) / side
    const column = start.column + across - reach
    const row = start.row + deep - reach
    // The search starts wherever the host is, but from there on it only goes over the floor.
    if (i > 0 && roomInCell(grid, grid.indoors, column, row) === 0) continue
    const isWanted = column === goal.column && row === goal.row
    const at = isWanted ? wanted : centerOf(grid, column, row)
    const away = Math.hypot(at.x - wanted.x, at.z - wanted.z)
    if (
      (!best || away < best.away) &&
      roomInCell(grid, grid.clearance, column, row) >= FIGURE_RADIUS &&
      (!regions || regions.has(roomInCell(grid, grid.region, column, row))) &&
      around.every((other) => Math.hypot(other.x - at.x, other.z - at.z) >= APART)
    ) {
      best = { away, at }
    }
    see(across + 1, deep)
    see(across - 1, deep)
    see(across, deep + 1)
    see(across, deep - 1)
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
