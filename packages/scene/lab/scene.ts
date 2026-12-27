import type {
  Avatar,
  FloorFinish,
  GridRect,
  OfficePlan,
  Opening,
  PlacedObject,
  PlanSubject,
  Room,
  Wall,
} from '@office/contracts'
import { TILE_METERS } from '@office/contracts'
import type { AgentLive, PersonCard } from '@office/contracts/api'
import type { OfficeSceneProps } from '../src/index.ts'

/** What the lab hands to the scene: the same props as the real office, with sample data. */
export type LabScene = Required<
  Pick<OfficeSceneProps, 'plan' | 'agents' | 'people' | 'departments' | 'devices'>
>

const SINCE = '2026-12-27T09:00:00.000Z'

export const agentCard = (id: string, name: string, extra: Partial<AgentLive> = {}): AgentLive => ({
  agentId: id,
  name,
  departmentId: null,
  orchestrator: false,
  color: '#3f9aa3',
  state: 'idle',
  place: { kind: 'desk' },
  slow: false,
  halted: false,
  detail: null,
  taskId: null,
  deadlineAt: null,
  since: SINCE,
  ...extra,
})

export const personCard = (id: string, name: string, avatar: Avatar): PersonCard => ({
  personId: id,
  name,
  jobTitle: null,
  departmentId: null,
  avatar,
})

export const labRoom = (
  id: string,
  name: string,
  floor: FloorFinish,
  ...rects: GridRect[]
): Room => ({
  id,
  name,
  kind: 'common',
  departmentId: null,
  rects,
  floor,
  source: 'template',
})

export const labWall = (
  id: string,
  [ax, az, bx, bz]: [number, number, number, number],
  { openings = [], ...extra }: Partial<Wall> = {},
): Wall => ({
  id,
  a: { x: ax, z: az },
  b: { x: bx, z: bz },
  thicknessMeters: 0.12,
  material: 'plaster',
  openings,
  source: 'template',
  ...extra,
})

export const labGap = (id: string, offsetMeters: number, widthMeters = 1.4): Opening => ({
  kind: 'gap',
  id,
  offsetMeters,
  widthMeters,
  source: 'template',
})

export const labObject = (
  id: string,
  piece: string,
  x: number,
  z: number,
  {
    rotation = 0,
    up = 0,
    color = null,
    ref = null,
  }: { rotation?: number; up?: number; color?: string | null; ref?: PlanSubject | null } = {},
): PlacedObject => ({
  id,
  piece,
  position: { x, z },
  rotation,
  elevationMeters: up,
  color,
  roomId: null,
  ref,
  source: 'template',
})

/** A desk with its chair, its screen and whoever sits there, looking towards +z. */
export function labDesk(
  id: string,
  x: number,
  z: number,
  ref: PlanSubject,
  { desk = 'desk.straight-160', screen = 'device.monitor-27' } = {},
): PlacedObject[] {
  return [
    labObject(`${id}-mesa`, desk, x, z),
    labObject(`${id}-silla`, 'chair.office', x, z - 1.5),
    labObject(`${id}-figura`, `avatar.${ref.type}`, x, z - 1.5, { ref }),
    labObject(`${id}-pantalla`, screen, x, z + 0.25, { rotation: 180, up: 0.74 }),
  ]
}

export const labPlan = (
  name: string,
  parts: { rooms: Room[]; walls: Wall[]; objects: PlacedObject[] },
): OfficePlan => ({
  schema: 'office-plan/1',
  tileMeters: TILE_METERS,
  name,
  floors: [{ id: 'planta', name: 'Planta', level: 0, heightMeters: 2.8, ...parts }],
})
