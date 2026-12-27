import { type Floor, roomContains, TILE_METERS } from '@office/contracts'
import { VIEW_ANGLES } from '../camera/rig.ts'
import type { Footprint } from '../geometry/footprint.ts'
import { wallParts } from '../geometry/walls.ts'
import { toWorld } from '../geometry/world.ts'
import { hit } from '../input/pick.ts'
import { towards } from '../light/SkyDome.ts'

interface Rect {
  x: number
  z: number
  w: number
  d: number
}

/** One way of writing a name: what it takes with letters one metre high, and how much it is liked. */
export interface LetteringBlock {
  w: number
  d: number
  weight: number
  /** What is written inside it. The empty end of a short line can have something over it. */
  lines?: readonly Rect[]
}

/** Where some words go on the floor: their corner and their size, in metres. */
export interface LetteringSpot<Block> extends Rect {
  /** Of the letters. */
  height: number
  block: Block
}

type Room = Floor['rooms'][number]
type View = 'isometric' | 'top'

/** From the one that looks best to the smallest that can be read from close by. */
const HEIGHTS = [0.44, 0.4, 0.36, 0.32, 0.28, 0.24, 0.2]
const CELL = 0.125
/** Air around the words, next to walls and furniture. */
const BORDER = 0.15
/** Half a cell, less the air that a block of words already has inside. */
const SLACK = 0.04
/** How many cells around them are looked at to find the place with the most air. */
const AIR = 8
/** Thinner than this is floor: words can go on a carpet if there is no other place. */
const CARPET = 0.03
const TO_CAMERA = { x: 1, z: 1 }
/** Whoever sits in a place, as something that hides the floor behind it. */
const SEATED = { rotation: 0, w: 0.5, d: 0.5, bottom: 0, top: 1.35 }

/**
 * Finds a clear piece of floor for the name of a room, where neither the furniture nor the walls in
 * front hide it from that view. The biggest words that fit, in the place with the most air around
 * them; null if there is no room for any.
 */
export function placeLettering<Block extends LetteringBlock>(
  room: Room,
  floor: Floor,
  footprints: readonly Footprint[],
  blocks: readonly Block[],
  view: View = 'isometric',
): LetteringSpot<Block> | null {
  const xs = room.rects.flatMap(({ x, w }) => [toWorld(x), toWorld(x + w)])
  const zs = room.rects.flatMap(({ z, d }) => [toWorld(z), toWorld(z + d)])
  const [left, back] = [Math.min(...xs), Math.min(...zs)]
  const columns = Math.round((Math.max(...xs) - left) / CELL)
  const rows = Math.round((Math.max(...zs) - back) / CELL)
  const area = { left, back, columns, rows }
  const cells = clearFloor(room, floor, footprints, area, view)
  const search = (enough: number) =>
    searchIn(area, (index) => (cells[index] ?? 0) >= enough, blocks)
  const options = [
    { spot: search(CLEAR), worth: 1 },
    { spot: search(BUSY), worth: 0.7 },
    { spot: search(COVERED), worth: 0.35 },
  ]
  const [best] = options.sort((a, b) => scoreOf(b.spot) * b.worth - scoreOf(a.spot) * a.worth)
  return best?.spot ?? null
}

/** How good a place is: big words, written in the way that is liked best. */
export const scoreOf = (spot: LetteringSpot<LetteringBlock> | null) =>
  spot ? spot.height * spot.block.weight : 0

/** Out of the room, taken, or behind something. */
const HIDDEN = 0
/** Under the bubble of an agent: almost as bad. */
const COVERED = 1
/** With a carpet on it or behind a glass: better somewhere else, unless the words are much bigger. */
const BUSY = 2
const CLEAR = 3

interface Area {
  left: number
  back: number
  columns: number
  rows: number
}

function searchIn<Block extends LetteringBlock>(
  { left, back, columns, rows }: Area,
  isClear: (index: number) => boolean,
  blocks: readonly Block[],
): LetteringSpot<Block> | null {
  // How many clear cells there are up and to the left of each one: with it, asking about a whole
  // rectangle costs the same as asking about a point.
  const sums = new Int32Array((columns + 1) * (rows + 1))
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      sums[(row + 1) * (columns + 1) + column + 1] =
        (sums[row * (columns + 1) + column + 1] ?? 0) +
        (sums[(row + 1) * (columns + 1) + column] ?? 0) -
        (sums[row * (columns + 1) + column] ?? 0) +
        (isClear(row * columns + column) ? 1 : 0)
    }
  }
  const at = (column: number, row: number) => sums[row * (columns + 1) + column] ?? 0
  const isWholeClear = (column: number, row: number, wide: number, deep: number) =>
    column >= 0 &&
    row >= 0 &&
    column + wide <= columns &&
    row + deep <= rows &&
    at(column + wide, row + deep) -
      at(column, row + deep) -
      at(column + wide, row) +
      at(column, row) ===
      wide * deep

  const options = HEIGHTS.flatMap((height) => blocks.map((block) => ({ height, block }))).sort(
    (a, b) => b.height * b.block.weight - a.height * a.block.weight,
  )
  for (const { height, block } of options) {
    const [w, d] = [block.w * height, block.d * height]
    const [wide, deep] = [Math.ceil(w / CELL), Math.ceil(d / CELL)]
    // The block goes in the middle of the cells it takes.
    const [indent, drop] = [(wide * CELL - w) / 2, (deep * CELL - d) / 2]
    const lines = (block.lines ?? [{ x: 0, z: 0, w: block.w, d: block.d }]).map((line) => ({
      column: Math.floor((indent + line.x * height) / CELL),
      row: Math.floor((drop + line.z * height) / CELL),
      endColumn: Math.ceil((indent + (line.x + line.w) * height) / CELL - 1e-6),
      endRow: Math.ceil((drop + (line.z + line.d) * height) / CELL - 1e-6),
    }))
    const isClearAround = (column: number, row: number, air: number) =>
      lines.every((line) =>
        isWholeClear(
          column + line.column - air,
          row + line.row - air,
          line.endColumn - line.column + 2 * air,
          line.endRow - line.row + 2 * air,
        ),
      )
    let best: { column: number; row: number; air: number } | null = null
    // From the front to the back and from the left: where the eye goes first.
    for (let row = rows - deep; row >= 0; row--) {
      for (let column = 0; column <= columns - wide; column++) {
        if (!isClearAround(column, row, 0)) continue
        let air = 0
        while (air < AIR && isClearAround(column, row, air + 1)) air++
        if (!best || air > best.air) best = { column, row, air }
      }
    }
    if (!best) continue
    return {
      x: left + best.column * CELL + indent,
      z: back + best.row * CELL + drop,
      w,
      d,
      height,
      block,
    }
  }
  return null
}

/** How much can be seen of each cell of the floor of a room. */
function clearFloor(
  room: Room,
  floor: Floor,
  footprints: readonly Footprint[],
  { left, back, columns, rows }: Area,
  view: View,
): Uint8Array {
  const cells = new Uint8Array(columns * rows)
  const each = (
    { minX, maxX, minZ, maxZ }: ReturnType<typeof boxOf>,
    change: (index: number, x: number, z: number) => void,
  ) => {
    const first = Math.max(0, Math.floor((minX - left) / CELL))
    const last = Math.min(columns - 1, Math.floor((maxX - left) / CELL))
    for (let row = Math.max(0, Math.floor((minZ - back) / CELL)); row < rows; row++) {
      const z = back + (row + 0.5) * CELL
      if (z - CELL / 2 > maxZ) break
      for (let column = first; column <= last; column++) {
        change(row * columns + column, left + (column + 0.5) * CELL, z)
      }
    }
  }
  const whole = {
    minX: left,
    maxX: left + columns * CELL,
    minZ: back,
    maxZ: back + rows * CELL,
  }
  const corners = [-BORDER, BORDER]
  each(whole, (index, x, z) => {
    const isInside = corners.every((dx) =>
      corners.every((dz) => roomContains(room, (x + dx) / TILE_METERS, (z + dz) / TILE_METERS)),
    )
    if (isInside) cells[index] = CLEAR
  })

  const lower = (level: number) => (index: number) => {
    cells[index] = Math.min(cells[index] ?? HIDDEN, level)
  }
  const [hide, cover, makeBusy] = [lower(HIDDEN), lower(COVERED), lower(BUSY)]
  const seated: { x: number; z: number }[] = []
  for (const { piece, ref, position } of floor.objects) {
    if (!piece.startsWith('avatar.')) continue
    const [seatX, seatZ] = [toWorld(position.x), toWorld(position.z)]
    seated.push({ x: seatX, z: seatZ })
    if (ref?.type !== 'agent') continue
    const around = { minX: seatX - 4, maxX: seatX + 4, minZ: seatZ - 4, maxZ: seatZ + 4 }
    each(around, (index, x, z) => {
      if (isUnderBubble(x - seatX, z - seatZ, view)) cover(index)
    })
  }

  const camera = towards(VIEW_ANGLES[view])
  const walls = wallParts(floor, TO_CAMERA).map(
    ({ x, z, alongX, length, thickness, bottom, top, kind, material }) => ({
      x,
      z,
      rotation: 0,
      w: alongX ? length : thickness,
      d: alongX ? thickness : length,
      bottom,
      top,
      isGlass: kind === 'pane' || material === 'glass',
    }),
  )
  const figures = seated.map((at) => ({ ...at, ...SEATED }))
  for (const thing of [...walls, ...footprints, ...figures]) {
    const lessen = 'isGlass' in thing && thing.isGlass ? makeBusy : hide
    const box = boxOf(thing)
    if (thing.top < CARPET) {
      each(box, makeBusy)
      continue
    }
    if (thing.bottom < 0.05) each(box, hide)
    // What it hides is its own shape, moved away from the camera as far as it is high.
    const [awayX, awayZ] = [camera[0] / camera[1], camera[2] / camera[1]].map((d) => d * thing.top)
    const behind = {
      minX: box.minX - Math.max(0, awayX ?? 0),
      maxX: box.maxX - Math.min(0, awayX ?? 0),
      minZ: box.minZ - Math.max(0, awayZ ?? 0),
      maxZ: box.maxZ - Math.min(0, awayZ ?? 0),
    }
    // A little bigger: asking about the middle of a cell has to answer for all of it.
    const grown = {
      ...thing,
      w: thing.w + 2 * SLACK,
      d: thing.d + 2 * SLACK,
      top: thing.top + SLACK,
    }
    each(behind, (index, x, z) => {
      if (cells[index] !== HIDDEN && hit({ x, z, towards: camera }, grown) !== null) lessen(index)
    })
  }
  return cells
}

/**
 * The floor that the bubble over a seat covers when it is only an icon, which is most of the time. Its
 * size is in pixels, so this is only right when the whole office is in sight: just when there are more
 * words than room for them.
 */
function isUnderBubble(dx: number, dz: number, view: View): boolean {
  if (view === 'top') return Math.abs(dx) < 0.3 && dz < 0 && dz > -1.2
  const [across, behind] = [(dx - dz) * Math.SQRT1_2, -(dx + dz) * Math.SQRT1_2]
  return Math.abs(across) < 0.25 && behind > 2.2 && behind < 3.2
}

/** What an object takes on the floor, with a little air around it. */
function boxOf({ x, z, w, d, rotation }: Pick<Footprint, 'x' | 'z' | 'w' | 'd' | 'rotation'>) {
  const [sin, cos] = [Math.abs(Math.sin(rotation)), Math.abs(Math.cos(rotation))]
  const air = 0.05 + CELL / 2
  const [halfX, halfZ] = [(w * cos + d * sin) / 2 + air, (w * sin + d * cos) / 2 + air]
  return { minX: x - halfX, maxX: x + halfX, minZ: z - halfZ, maxZ: z + halfZ }
}
