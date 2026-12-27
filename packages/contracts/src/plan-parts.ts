import type {
  FloorFinish,
  GridRect,
  Opening,
  PieceId,
  PlacedObject,
  PlanSubject,
  Room,
  RoomKind,
  Wall,
  WallMaterial,
} from './office-plan.ts'

// What an office written in code is made of: the example company and `arrangeOffice`. Everything on
// the floor is in tiles, as in the plan, and the openings of a wall are in metres.

export const room = (
  id: string,
  name: string,
  kind: RoomKind,
  floor: FloorFinish,
  rects: GridRect[],
  departmentId: string | null = null,
): Room => ({ id, name, kind, departmentId, rects, floor, source: 'template' })

export const door = (
  id: string,
  offsetMeters: number,
  { double = false, opensTo = 'right' }: { double?: boolean; opensTo?: 'left' | 'right' } = {},
): Opening => ({
  kind: 'door',
  id,
  offsetMeters,
  widthMeters: double ? 1.6 : 0.9,
  heightMeters: 2.1,
  leaf: double ? 'double' : 'single',
  hinge: 'start',
  opensTo,
  source: 'template',
})

export const windowAt = (id: string, offsetMeters: number, widthMeters: number): Opening => ({
  kind: 'window',
  id,
  offsetMeters,
  widthMeters,
  heightMeters: 1.6,
  sillMeters: 0.8,
  source: 'template',
})

export const gap = (id: string, offsetMeters: number, widthMeters: number): Opening => ({
  kind: 'gap',
  id,
  offsetMeters,
  widthMeters,
  source: 'template',
})

type Corner = [x: number, z: number]

const wallOf = (
  thicknessMeters: number,
  id: string,
  [ax, az]: Corner,
  [bx, bz]: Corner,
  openings: Opening[],
  material: WallMaterial,
): Wall => ({
  id,
  a: { x: ax, z: az },
  b: { x: bx, z: bz },
  thicknessMeters,
  material,
  openings,
  source: 'template',
})

export const wall = (
  id: string,
  a: Corner,
  b: Corner,
  openings: Opening[] = [],
  material: WallMaterial = 'plaster',
) => wallOf(material === 'glass' ? 0.06 : 0.12, id, a, b, openings, material)

export const outerWall = (id: string, a: Corner, b: Corner, openings: Opening[] = []) =>
  wallOf(0.24, id, a, b, openings, 'plaster')

export function put(
  id: string,
  piece: PieceId,
  roomId: string,
  x: number,
  z: number,
  rotation = 0,
  { elevation = 0, ref = null }: { elevation?: number; ref?: PlanSubject | null } = {},
): PlacedObject {
  return {
    id,
    piece,
    position: { x, z },
    rotation: rotation % 360,
    elevationMeters: elevation,
    color: null,
    roomId,
    ref,
    source: 'template',
  }
}

export type Gear = 'laptop' | 'screen' | 'dual' | 'extra-screen' | 'phone' | 'plant' | 'lamp'
/** Piece and where it goes, in tiles: to the right of whoever sits there, and away from them. */
const GEAR: Record<Gear, [piece: PieceId, right: number, ahead: number]> = {
  laptop: ['device.laptop', 0, 0],
  screen: ['device.monitor-27', 0, 0.5],
  dual: ['device.monitor-dual', 0, 0.5],
  'extra-screen': ['device.monitor-27', 0.75, 0.5],
  phone: ['device.phone', -0.75, 0],
  plant: ['plant.small', 1.25, 0.5],
  lamp: ['lamp.desk', -1.25, 0.25],
}

export interface Workplace {
  id: string
  roomId: string
  x: number
  z: number
  /** Where they look, in degrees. The desk is in front of them. */
  facing?: 0 | 180
  /** Null for a desk that nobody uses yet. */
  who: PlanSubject | null
  gear: Gear[]
  desk?: PieceId
  chair?: PieceId
}

/** A desk with its chair, what is on it and whoever sits there. */
export function workplace({ id, roomId, x, z, facing = 0, who, gear, ...pieces }: Workplace) {
  const turn = facing === 0 ? 1 : -1
  const big = pieces.desk === 'desk.boss-200'
  const top = big ? 0.75 : 0.74
  const seat = [x, z - 1.5 * turn] as const
  return [
    put(`${id}-mesa`, pieces.desk ?? 'desk.straight-160', roomId, x, z, facing),
    put(`${id}-silla`, pieces.chair ?? 'chair.office', roomId, ...seat, facing),
    ...(who
      ? [put(`${id}-ocupante`, `avatar.${who.type}`, roomId, ...seat, facing, { ref: who })]
      : []),
    ...gear.map((item) => {
      const [piece, side, ahead] = GEAR[item]
      const right = big && Math.abs(side) > 1 ? side * 1.4 : side
      const place = [x - right * turn, z + ahead * turn] as const
      return put(`${id}-${item}`, piece, roomId, ...place, facing + 180, { elevation: top })
    }),
  ]
}
