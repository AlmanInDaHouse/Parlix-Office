import * as z from 'zod'
import { HexColor, Id, planElement, TILE_METERS } from './common.ts'
import { checkOfficePlan } from './office-plan-check.ts'

export const OFFICE_PLAN_SCHEMA = 'office-plan/1'

// Units: everything measured on the floor grid (x, z, w, d) is in tiles; every field that ends in
// `Meters` is in metres. World axes are x to the right, z towards the viewer and y up.

const Tile = z.int().min(-2000).max(2000)
const TileSpan = z.int().min(1).max(400)
/** Furniture may sit between grid lines, down to a quarter of a tile (12.5 cm). */
const QuarterTile = z.number().min(-2000).max(2000).multipleOf(0.25)

export const GridPoint = z.strictObject({ x: Tile, z: Tile })
export type GridPoint = z.infer<typeof GridPoint>

export const GridRect = z.strictObject({ x: Tile, z: Tile, w: TileSpan, d: TileSpan })
export type GridRect = z.infer<typeof GridRect>

export const RoomKind = z.enum(['department', 'boss', 'meeting', 'common'])
export type RoomKind = z.infer<typeof RoomKind>

export const FloorFinish = z.enum([
  'oak',
  'walnut',
  'concrete',
  'terrazzo',
  'tile',
  'carpet-grey',
  'carpet-blue',
  'carpet-green',
  'carpet-clay',
])
export type FloorFinish = z.infer<typeof FloorFinish>

export const Room = planElement({
  id: Id,
  name: z.string().min(1).max(80),
  kind: RoomKind,
  /** Only rooms of kind `department` can point to one; null while nobody has assigned it. */
  departmentId: Id.nullable(),
  /** One rectangle, or several touching ones for L, T or U shapes. */
  rects: z.array(GridRect).min(1).max(12),
  floor: FloorFinish,
})
export type Room = z.infer<typeof Room>

const openingPosition = {
  id: Id,
  /** From the wall's `a` end to the nearest edge of the opening. */
  offsetMeters: z.number().min(0).max(1000),
  widthMeters: z.number().min(0.4).max(20),
}

export const DoorOpening = planElement({
  kind: z.literal('door'),
  ...openingPosition,
  heightMeters: z.number().min(1.6).max(6),
  leaf: z.enum(['single', 'double', 'sliding']),
  /** Which end of the opening holds the hinge, walking from `a` to `b`. */
  hinge: z.enum(['start', 'end']),
  /** Which side the leaf opens to, walking from `a` to `b`. */
  opensTo: z.enum(['left', 'right']),
})

export const WindowOpening = planElement({
  kind: z.literal('window'),
  ...openingPosition,
  heightMeters: z.number().min(0.2).max(6),
  sillMeters: z.number().min(0).max(4),
})

/** A passage without a door, from floor to ceiling. */
export const GapOpening = planElement({ kind: z.literal('gap'), ...openingPosition })

export const Opening = z.discriminatedUnion('kind', [DoorOpening, WindowOpening, GapOpening])
export type Opening = z.infer<typeof Opening>

export const WallMaterial = z.enum(['plaster', 'glass', 'brick', 'wood'])
export type WallMaterial = z.infer<typeof WallMaterial>

export const Wall = planElement({
  id: Id,
  a: GridPoint,
  b: GridPoint,
  thicknessMeters: z.number().min(0.04).max(0.8),
  material: WallMaterial,
  openings: z.array(Opening).max(40),
})
export type Wall = z.infer<typeof Wall>

/** Catalogue id, such as `desk.straight-160`. The catalogue itself lives in packages/scene. */
export const PieceId = z
  .string()
  .max(64)
  .regex(/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/)
export type PieceId = z.infer<typeof PieceId>

export const PlanSubject = z.strictObject({ type: z.enum(['agent', 'person', 'device']), id: Id })
export type PlanSubject = z.infer<typeof PlanSubject>

export const PlacedObject = planElement({
  id: Id,
  piece: PieceId,
  position: z.strictObject({ x: QuarterTile, z: QuarterTile }),
  /** Degrees, counter-clockwise seen from above. At 0 the piece faces the viewer (+z). */
  rotation: z.int().min(0).max(359),
  /** Height of the base above the floor: 0 on the ground, the desk height for a monitor. */
  elevationMeters: z.number().min(0).max(6),
  /** Null keeps the catalogue colour. */
  color: HexColor.nullable(),
  roomId: Id.nullable(),
  /** Who or what this object stands for. What they are doing is live state, never part of the plan. */
  ref: PlanSubject.nullable(),
})
export type PlacedObject = z.infer<typeof PlacedObject>

export const Floor = z.strictObject({
  id: Id,
  name: z.string().min(1).max(80),
  level: z.int().min(-10).max(200),
  heightMeters: z.number().min(2).max(10),
  rooms: z.array(Room).max(200),
  walls: z.array(Wall).max(2000),
  objects: z.array(PlacedObject).max(5000),
})
export type Floor = z.infer<typeof Floor>

export const OfficePlan = z
  .strictObject({
    schema: z.literal(OFFICE_PLAN_SCHEMA),
    tileMeters: z.literal(TILE_METERS),
    name: z.string().min(1).max(120),
    floors: z.array(Floor).min(1).max(20),
  })
  .superRefine((plan, ctx) => {
    for (const issue of checkOfficePlan(plan)) {
      ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message, input: plan })
    }
  })
export type OfficePlan = z.infer<typeof OfficePlan>
