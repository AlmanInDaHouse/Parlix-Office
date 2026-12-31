import {
  type Floor,
  type Opening,
  roomAt,
  TILE_METERS,
  type Wall,
  type WallMaterial,
  wallLengthMeters,
} from '@office/contracts'
import { type FloorPoint, toWorld } from './world.ts'

/**
 * How a stretch of wall stands between the viewer and the rooms: behind them, in front of them, or
 * with a room on each side.
 */
export type WallSide = 'back' | 'front' | 'inner'

/** The model is sectioned, like the ones in a studio, so that the inside is always visible. */
export const CUT_HEIGHT: Record<WallSide, number> = { back: 1.5, inner: 1.2, front: 0.32 }

/** A box of wall. All of them are straight, so `alongX` is all the rotation there is. */
export interface WallPart {
  wallId: string
  /** `sill` and `lintel` are the wall under and above a window; `pane` is its glass. */
  kind: 'wall' | 'sill' | 'pane' | 'lintel'
  openingId: string | null
  material: WallMaterial
  side: WallSide
  alongX: boolean
  /** Centre on the floor and measures, in metres. */
  x: number
  z: number
  length: number
  thickness: number
  bottom: number
  top: number
}

/** A door leaf standing open. */
export interface DoorLeaf {
  openingId: string
  hinge: FloorPoint
  /** Where its free edge is, open and closed. The arc between both is what a plan draws. */
  open: FloorPoint
  closed: FloorPoint
  width: number
  sliding: boolean
  side: WallSide
}

const EPSILON = 1e-4
const DOOR_ANGLE = (84 * Math.PI) / 180
/** Folded back against its wall: what one does with a door that would close the corridor. */
const FLAT_ANGLE = (177 * Math.PI) / 180
/** What someone needs to pass between the edge of an open door and the wall in front of it. */
const PASSAGE = 0.65
export const DOOR_THICKNESS = 0.04

const isAlongX = (wall: Pick<Wall, 'a' | 'b'>) => wall.a.z === wall.b.z

/** Walks a wall from `a`: a point at `along` metres, moved `aside` metres to the right hand. */
function walker(wall: Wall) {
  const alongX = isAlongX(wall)
  const forward = Math.sign(alongX ? wall.b.x - wall.a.x : wall.b.z - wall.a.z)
  const [ax, az] = [toWorld(wall.a.x), toWorld(wall.a.z)]
  return (along: number, aside = 0): FloorPoint =>
    alongX
      ? { x: ax + forward * along, z: az + forward * aside }
      : { x: ax - forward * aside, z: az + forward * along }
}

/** Every box the walls of a floor are made of, seen by a camera that is towards `toCamera`. */
export function wallParts(floor: Floor, toCamera: FloorPoint): WallPart[] {
  return floor.walls.flatMap((wall) => partsOf(wall, floor, toCamera))
}

function partsOf(wall: Wall, floor: Floor, toCamera: FloorPoint): WallPart[] {
  const length = wallLengthMeters(wall)
  const at = walker(wall)
  const sides = sidesOf(wall, floor, toCamera)
  const sideAt = (along: number) =>
    sides[Math.min(sides.length - 1, Math.max(0, Math.floor(along / TILE_METERS)))] ?? 'inner'

  const [before, after] = endsOf(wall, floor.walls)
  const marks = [-before, length + after]
  sides.forEach((side, tile) => {
    if (tile > 0 && side !== sides[tile - 1]) marks.push(tile * TILE_METERS)
  })
  for (const { offsetMeters, widthMeters } of wall.openings) {
    marks.push(offsetMeters, offsetMeters + widthMeters)
  }
  marks.sort((a, b) => a - b)

  const parts: WallPart[] = []
  marks.forEach((from, index) => {
    const to = marks[index + 1]
    if (to === undefined || to - from < EPSILON) return
    const middle = (from + to) / 2
    const side = sideAt(middle)
    const opening = wall.openings.find(
      ({ offsetMeters, widthMeters }) =>
        middle > offsetMeters && middle < offsetMeters + widthMeters,
    )
    const base = {
      wallId: wall.id,
      openingId: opening?.id ?? null,
      material: wall.material,
      side,
      alongX: isAlongX(wall),
      ...at(middle),
      length: to - from,
      thickness: wall.thicknessMeters,
    }
    for (const slice of slicesOf(opening, CUT_HEIGHT[side])) parts.push({ ...base, ...slice })
  })
  return parts
}

type Slice = Pick<WallPart, 'kind' | 'bottom' | 'top'>

/** What there is from the floor to the cut, with or without an opening. */
function slicesOf(opening: Opening | undefined, cut: number): Slice[] {
  if (!opening) return [{ kind: 'wall', bottom: 0, top: cut }]
  if (opening.kind === 'gap') return []
  if (opening.kind === 'door') {
    return opening.heightMeters < cut
      ? [{ kind: 'lintel', bottom: opening.heightMeters, top: cut }]
      : []
  }
  const head = opening.sillMeters + opening.heightMeters
  const slices: Slice[] = [
    { kind: 'sill', bottom: 0, top: Math.min(opening.sillMeters, cut) },
    { kind: 'pane', bottom: opening.sillMeters, top: Math.min(head, cut) },
    { kind: 'lintel', bottom: head, top: cut },
  ]
  return slices.filter((slice) => slice.top - slice.bottom > EPSILON)
}

/** For each tile of a wall, whether it hides a room, closes one from behind or separates two. */
function sidesOf(wall: Wall, floor: Floor, toCamera: FloorPoint): WallSide[] {
  const alongX = isAlongX(wall)
  const tiles = Math.round(wallLengthMeters(wall) / TILE_METERS)
  const forward = Math.sign(alongX ? wall.b.x - wall.a.x : wall.b.z - wall.a.z)
  const near = Math.sign(alongX ? toCamera.z : toCamera.x) / 2
  return Array.from({ length: tiles }, (_, tile) => {
    const along = forward * (tile + 0.5)
    const beside = (aside: number) =>
      alongX
        ? roomAt(floor, wall.a.x + along, wall.a.z + aside)
        : roomAt(floor, wall.a.x + aside, wall.a.z + along)
    // Seen exactly edge-on it hides nothing.
    if (near === 0) return 'inner'
    const [front, back] = [beside(near), beside(-near)]
    if (back && !front) return 'front'
    return front && !back ? 'back' : 'inner'
  })
}

/**
 * How much each end of a wall has to grow (or shrink, if negative) so that corners are filled exactly
 * once. Plans draw walls by their centre line, which leaves a notch at every outer corner.
 */
function endsOf(wall: Wall, walls: readonly Wall[]): [number, number] {
  const grow = (end: { x: number; z: number }) => {
    let extra = 0
    for (const other of walls) {
      if (other === wall || isAlongX(other) === isAlongX(wall)) continue
      const reaches = isAlongX(other)
        ? other.a.z === end.z && between(end.x, other.a.x, other.b.x)
        : other.a.x === end.x && between(end.z, other.a.z, other.b.z)
      if (!reaches) continue
      const half = other.thicknessMeters / 2
      const isCorner =
        (other.a.x === end.x && other.a.z === end.z) || (other.b.x === end.x && other.b.z === end.z)
      if (!isCorner || winsCorner(other, wall)) return -half
      extra = Math.max(extra, half)
    }
    return extra
  }
  return [grow(wall.a), grow(wall.b)]
}

const between = (value: number, a: number, b: number) =>
  value >= Math.min(a, b) && value <= Math.max(a, b)

/** The solid one keeps the corner, then the thick one, then the one along x. */
function winsCorner(one: Wall, other: Wall) {
  const [solid, otherSolid] = [one.material !== 'glass', other.material !== 'glass']
  if (solid !== otherSolid) return solid
  if (one.thicknessMeters !== other.thicknessMeters) {
    return one.thicknessMeters > other.thicknessMeters
  }
  return isAlongX(one)
}

export interface WallBehind {
  side: WallSide
  /** From the point to the face of the wall. Negative when the point is inside of it. */
  gap: number
}

/** The wall that a point has behind it, looking up to half a metre in that direction. */
export function wallBehind(
  floor: Floor,
  toCamera: FloorPoint,
  at: FloorPoint,
  behind: FloorPoint,
): WallBehind | null {
  const looksAlongX = Math.abs(behind.x) > Math.abs(behind.z)
  let found: (WallBehind & { away: number }) | null = null
  for (const wall of floor.walls) {
    if (isAlongX(wall) === looksAlongX) continue
    const [wallAt, along, from] = isAlongX(wall)
      ? [toWorld(wall.a.z), at.x, toWorld(Math.min(wall.a.x, wall.b.x))]
      : [toWorld(wall.a.x), at.z, toWorld(Math.min(wall.a.z, wall.b.z))]
    const away = looksAlongX ? (wallAt - at.x) * behind.x : (wallAt - at.z) * behind.z
    const inside = along - from
    if (away < -0.1 || away > 0.5 || inside < 0 || inside > wallLengthMeters(wall)) continue
    if (found && found.away <= away) continue
    const sides = sidesOf(wall, floor, toCamera)
    const startsAtA = isAlongX(wall) ? wall.a.x < wall.b.x : wall.a.z < wall.b.z
    const tile = Math.min(sides.length - 1, Math.floor(inside / TILE_METERS))
    const side = sides[startsAtA ? tile : sides.length - 1 - tile]
    // A glass wall is thinner than it says: what hangs on it touches the posts between its sheets.
    const half = wall.thicknessMeters / (wall.material === 'glass' ? 4 : 2)
    if (side) found = { away, side, gap: away - half }
  }
  return found
}

/** From a wall to the next one in front of it, looking from `at` to the side where `aside` is. */
function roomInFront(floor: Floor, wall: Wall, at: FloorPoint, aside: FloorPoint): number {
  const alongX = isAlongX(wall)
  const [here, along, sense] = alongX
    ? [at.z, at.x, Math.sign(aside.z - at.z)]
    : [at.x, at.z, Math.sign(aside.x - at.x)]
  let nearest = Number.POSITIVE_INFINITY
  for (const other of floor.walls) {
    if (other === wall || isAlongX(other) !== alongX) continue
    const [line, from, to] = alongX
      ? [other.a.z, other.a.x, other.b.x]
      : [other.a.x, other.a.z, other.b.z]
    const away = (toWorld(line) - here) * sense
    if (away <= EPSILON || !between(along, toWorld(from), toWorld(to))) continue
    nearest = Math.min(nearest, away - (wall.thicknessMeters + other.thicknessMeters) / 2)
  }
  return nearest
}

/** The doors of a floor, standing open so that people can go through. */
export function doorLeaves(floor: Floor, toCamera: FloorPoint): DoorLeaf[] {
  return floor.walls.flatMap((wall) => {
    const at = walker(wall)
    const sides = sidesOf(wall, floor, toCamera)
    return wall.openings.flatMap((opening) => {
      if (opening.kind !== 'door') return []
      const { offsetMeters: start, widthMeters: width } = opening
      const aside = opening.opensTo === 'right' ? 1 : -1
      const side = sides[Math.floor((start + width / 2) / TILE_METERS)] ?? 'inner'

      if (opening.leaf === 'sliding') {
        // Parked beside the opening, on the side it slides along.
        const offset = aside * (wall.thicknessMeters / 2 + DOOR_THICKNESS)
        const [from, to] =
          opening.hinge === 'start' ? [start, start - width] : [start + width, start + 2 * width]
        const [hinge, open] = [at(from, offset), at(to, offset)]
        return [{ openingId: opening.id, hinge, open, closed: open, width, sliding: true, side }]
      }
      const leaf = (offset: number, towards: 1 | -1, size: number): DoorLeaf => {
        const hinge = at(offset)
        const isTight = roomInFront(floor, wall, hinge, at(offset, aside)) < size + PASSAGE
        const angle = isTight ? FLAT_ANGLE : DOOR_ANGLE
        // Folded back it lies beside the wall, not inside it.
        const lift = isTight ? aside * (wall.thicknessMeters / 2 + DOOR_THICKNESS) : 0
        return {
          openingId: opening.id,
          hinge: at(offset, lift),
          open: at(
            offset + towards * size * Math.cos(angle),
            lift + aside * size * Math.sin(angle),
          ),
          closed: at(offset + towards * size, lift),
          width: size,
          sliding: false,
          side,
        }
      }
      if (opening.leaf === 'double') {
        return [leaf(start, 1, width / 2), leaf(start + width, -1, width / 2)]
      }
      return [opening.hinge === 'start' ? leaf(start, 1, width) : leaf(start + width, -1, width)]
    })
  })
}
