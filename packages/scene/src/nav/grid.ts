import { type Floor, roomAt, TILE_METERS } from '@office/contracts'
import { footprintOf } from '../geometry/footprint.ts'
import { DOOR_THICKNESS, doorLeaves } from '../geometry/walls.ts'
import { type FloorPoint, toWorld, worldBounds } from '../geometry/world.ts'

/** Half the width of someone walking. Nobody gets closer than this to a wall or a table. */
export const FIGURE_RADIUS = 0.24
/** With more room than this on each side, one place is as good as another. */
export const COMFORT = 0.5
const CELL = 0.125

/** Something that cannot be walked through: a rectangle on the floor, turned. */
export interface Obstacle extends FloorPoint {
  kind: 'wall' | 'door' | 'furniture' | 'seat'
  halfW: number
  halfD: number
  cos: number
  sin: number
}

/** Where one can walk. Every cell knows how far it is from the nearest thing in the way. */
export interface NavGrid {
  minX: number
  minZ: number
  columns: number
  rows: number
  cell: number
  /** Metres to the nearest obstacle, up to `COMFORT`. */
  clearance: Float32Array
  /** The same without counting seats: how one gets up from a chair and sits down on it. */
  clearanceOverSeats: Float32Array
  /** 1 in the rooms and 0 in the walls and outside, whatever furniture there is. */
  indoors: Uint8Array
  /** A number for each part of the floor that can be walked without leaving it, and 0 for the rest. */
  region: Uint16Array
}

/** Whoever sits on it can go over it to get up and to sit down. */
const isSeat = (piece: string) => /^(chair|stool|sofa|armchair)\./.test(piece)

export function obstaclesOf(floor: Floor): Obstacle[] {
  const box = (
    kind: Obstacle['kind'],
    [x, z, w, d]: [number, number, number, number],
    turn = 0,
  ): Obstacle => ({
    kind,
    x,
    z,
    halfW: w / 2,
    halfD: d / 2,
    cos: Math.cos(turn),
    sin: Math.sin(turn),
  })
  const walls = floor.walls.flatMap((wall) => {
    const alongX = wall.a.z === wall.b.z
    const [a, b] = alongX ? [wall.a.x, wall.b.x] : [wall.a.z, wall.b.z]
    const forward = Math.sign(b - a)
    const at = toWorld(alongX ? wall.a.z : wall.a.x)
    const stretch = (from: number, to: number) => {
      const middle = toWorld(a) + (forward * (from + to)) / 2
      return alongX
        ? box('wall', [middle, at, to - from, wall.thicknessMeters])
        : box('wall', [at, middle, wall.thicknessMeters, to - from])
    }
    const passages = wall.openings
      .filter((opening) => opening.kind !== 'window')
      .sort((one, other) => one.offsetMeters - other.offsetMeters)
    const stretches: Obstacle[] = []
    let done = 0
    for (const { offsetMeters, widthMeters } of passages) {
      if (offsetMeters > done) stretches.push(stretch(done, offsetMeters))
      done = offsetMeters + widthMeters
    }
    const length = Math.abs(toWorld(b - a))
    if (length > done) stretches.push(stretch(done, length))
    return stretches
  })
  const doors = doorLeaves(floor, { x: 1, z: 1 }).map(({ hinge, open, width }) =>
    box(
      'door',
      [(hinge.x + open.x) / 2, (hinge.z + open.z) / 2, width, DOOR_THICKNESS],
      Math.atan2(-(open.z - hinge.z), open.x - hinge.x),
    ),
  )
  const furniture = floor.objects
    .map((object) => footprintOf(object, floor, { x: 1, z: 1 }))
    .filter(({ blocks }) => blocks)
    .map(({ object, x, z, w, d, rotation }) =>
      box(isSeat(object.piece) ? 'seat' : 'furniture', [x, z, w, d], rotation),
    )
  return [...walls, ...doors, ...furniture]
}

/** From a point to the edge of an obstacle; 0 inside it. */
function distanceTo({ x, z, halfW, halfD, cos, sin }: Obstacle, px: number, pz: number): number {
  const [dx, dz] = [px - x, pz - z]
  const across = Math.max(0, Math.abs(dx * cos - dz * sin) - halfW)
  const deep = Math.max(0, Math.abs(dx * sin + dz * cos) - halfD)
  return Math.hypot(across, deep)
}

/** How much room there is around a point, exactly. The grid below is the quick version of this. */
export function distanceToNearest(obstacles: readonly Obstacle[], { x, z }: FloorPoint): number {
  return obstacles.reduce(
    (nearest, obstacle) => Math.min(nearest, distanceTo(obstacle, x, z)),
    Number.POSITIVE_INFINITY,
  )
}

export function navGrid(floor: Floor): NavGrid {
  const { center, width, depth } = worldBounds(floor)
  const [minX, minZ] = [center[0] - width / 2, center[1] - depth / 2]
  const columns = Math.max(1, Math.ceil(width / CELL))
  const rows = Math.max(1, Math.ceil(depth / CELL))
  const clearance = new Float32Array(columns * rows)
  const grid: NavGrid = {
    minX,
    minZ,
    columns,
    rows,
    cell: CELL,
    clearance,
    clearanceOverSeats: clearance,
    indoors: new Uint8Array(columns * rows),
    region: new Uint16Array(columns * rows),
  }

  // Only inside: a hole between two buildings is not a corridor.
  const perTile = Math.round(TILE_METERS / CELL)
  for (let row = 0; row < rows; row += perTile) {
    for (let column = 0; column < columns; column += perTile) {
      const { x, z } = centerOf(grid, column, row)
      if (!roomAt(floor, x / TILE_METERS, z / TILE_METERS)) continue
      for (let j = row; j < Math.min(rows, row + perTile); j++) {
        clearance.fill(COMFORT, j * columns + column, j * columns + column + perTile)
      }
    }
  }
  const obstacles = obstaclesOf(floor)
  const stampAll = (...kinds: Obstacle['kind'][]) => {
    for (const each of obstacles) if (kinds.includes(each.kind)) stamp(grid, clearance, each)
  }
  stampAll('wall')
  // A sheet of glass is thinner than a cell: the cells on both sides of it count as wall.
  grid.indoors = Uint8Array.from(clearance, (room) => (room > CELL * 0.75 ? 1 : 0))
  stampAll('door', 'furniture')
  grid.clearanceOverSeats = clearance.slice()
  stampAll('seat')
  markRegions(grid)
  return grid
}

function markRegions({ clearance, region, columns, rows }: NavGrid) {
  let count = 0
  const edge: number[] = []
  const enter = (index: number) => {
    if (region[index] || (clearance[index] ?? 0) < FIGURE_RADIUS) return
    region[index] = count
    edge.push(index)
  }
  for (let first = 0; first < region.length; first++) {
    if (region[first] || (clearance[first] ?? 0) < FIGURE_RADIUS) continue
    count++
    enter(first)
    while (edge.length > 0) {
      const index = edge.pop() as number
      const column = index % columns
      if (column > 0) enter(index - 1)
      if (column < columns - 1) enter(index + 1)
      if (index >= columns) enter(index - columns)
      if (index < columns * (rows - 1)) enter(index + columns)
    }
  }
}

function stamp(grid: NavGrid, into: Float32Array, obstacle: Obstacle) {
  const { x, z, halfW, halfD, cos, sin } = obstacle
  // Only as far as it is noticed: a wall that crosses the whole office is still thin.
  const across = Math.abs(cos) * halfW + Math.abs(sin) * halfD + COMFORT
  const deep = Math.abs(sin) * halfW + Math.abs(cos) * halfD + COMFORT
  const [first, last] = [
    cellAt(grid, { x: x - across, z: z - deep }),
    cellAt(grid, { x: x + across, z: z + deep }),
  ]
  for (let row = Math.max(0, first.row); row <= Math.min(grid.rows - 1, last.row); row++) {
    const start = Math.max(0, first.column)
    for (let column = start; column <= Math.min(grid.columns - 1, last.column); column++) {
      const index = row * grid.columns + column
      const point = centerOf(grid, column, row)
      const away = distanceTo(obstacle, point.x, point.z)
      if (away < (into[index] ?? 0)) into[index] = away
    }
  }
}

export const cellAt = ({ minX, minZ, cell }: NavGrid, { x, z }: FloorPoint) => ({
  column: Math.floor((x - minX) / cell),
  row: Math.floor((z - minZ) / cell),
})

export const centerOf = (grid: NavGrid, column: number, row: number): FloorPoint => ({
  x: grid.minX + (column + 0.5) * grid.cell,
  z: grid.minZ + (row + 0.5) * grid.cell,
})

/** How much room there is in a cell, 0 outside of the floor. */
export function roomInCell(
  grid: NavGrid,
  from: Float32Array | Uint8Array | Uint16Array,
  column: number,
  row: number,
): number {
  if (column < 0 || row < 0 || column >= grid.columns || row >= grid.rows) return 0
  return from[row * grid.columns + column] ?? 0
}
