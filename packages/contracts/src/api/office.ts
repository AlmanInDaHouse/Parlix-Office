import * as z from 'zod'
import { Avatar } from '../avatar.ts'
import { HexColor, Id, IsoDateTime } from '../common.ts'
import { waitsForPerson } from '../live.ts'
import { AgentPlace, AgentState, EventActor, OfficeEvent } from '../office-event.ts'
import { OfficePlan } from '../office-plan.ts'
import { endpoint } from './endpoint.ts'

export const PlanVersionInfo = z.strictObject({
  version: z.int().min(1),
  savedAt: IsoDateTime,
  savedBy: EventActor,
  note: z.string().max(200).nullable(),
})
export type PlanVersionInfo = z.infer<typeof PlanVersionInfo>

export const PlanVersion = z.strictObject({ info: PlanVersionInfo, plan: OfficePlan })
export type PlanVersion = z.infer<typeof PlanVersion>

export const SavePlanRequest = z.strictObject({
  plan: OfficePlan,
  /** The version being edited; null for the first one. If someone saved in between: `conflict`. */
  baseVersion: z.int().min(1).nullable(),
  note: z.string().max(200).nullable(),
})
export type SavePlanRequest = z.infer<typeof SavePlanRequest>

export const AgentLive = z
  .strictObject({
    agentId: Id,
    name: z.string(),
    departmentId: Id.nullable(),
    orchestrator: z.boolean(),
    color: HexColor,
    state: AgentState,
    place: AgentPlace,
    slow: z.boolean(),
    halted: z.boolean(),
    detail: z.string().nullable(),
    taskId: Id.nullable(),
    deadlineAt: IsoDateTime.nullable(),
    /** Null while it waits for a person, and only then: see `sinceOf`. */
    since: IsoDateTime.nullable(),
  })
  .refine(({ state, since }) => (since === null) === waitsForPerson(state), {
    path: ['since'],
    message: 'Desde cuándo está así se dice siempre, menos cuando espera a una persona',
  })
export type AgentLive = z.infer<typeof AgentLive>

export const PersonCard = z.strictObject({
  personId: Id,
  name: z.string(),
  jobTitle: z.string().nullable(),
  departmentId: Id.nullable(),
  avatar: Avatar,
})
export type PersonCard = z.infer<typeof PersonCard>

export const DeviceCard = z.strictObject({
  deviceId: Id,
  name: z.string(),
  kind: z.enum(['desktop', 'laptop', 'server', 'printer', 'network', 'other']),
})
export type DeviceCard = z.infer<typeof DeviceCard>

export const DepartmentCard = z.strictObject({
  departmentId: Id,
  name: z.string(),
  color: HexColor,
})
export type DepartmentCard = z.infer<typeof DepartmentCard>

/** Everything needed to draw the office now. Live changes continue from `seq` through the stream. */
export const OfficeSnapshot = z.strictObject({
  seq: z.int().min(0),
  at: IsoDateTime,
  departments: z.array(DepartmentCard),
  agents: z.array(AgentLive),
  people: z.array(PersonCard),
  devices: z.array(DeviceCard),
})
export type OfficeSnapshot = z.infer<typeof OfficeSnapshot>

export const EventPage = z.strictObject({
  events: z.array(OfficeEvent),
  /** Last sequence of the company, to know whether there is more. */
  lastSeq: z.int().min(0),
})
export type EventPage = z.infer<typeof EventPage>

/**
 * Where a replay starts (R8). The client applies the events between `afterSeq` and `lastSeq` on top
 * with `applyOfficeEvent`, the same function that moves the office live.
 */
export const ReplayStart = z.strictObject({
  from: IsoDateTime,
  to: IsoDateTime,
  afterSeq: z.int().min(0),
  /** The same as `afterSeq` when nothing happened in between. */
  lastSeq: z.int().min(0),
  /** How each agent was right before the first event. Only those that still exist. */
  agents: z.array(AgentLive),
  /** The plan people saw then. */
  planVersion: z.int().min(1).nullable(),
})
export type ReplayStart = z.infer<typeof ReplayStart>

const VersionParam = z.strictObject({ version: z.coerce.number().int().min(1) })

export const officeEndpoints = {
  getPlan: endpoint({
    method: 'get',
    path: '/api/office/plan',
    summary: 'La planta actual',
    response: z.strictObject({ current: PlanVersion.nullable() }),
  }),
  savePlan: endpoint({
    method: 'put',
    path: '/api/office/plan',
    summary: 'Guarda una versión nueva de la planta',
    body: SavePlanRequest,
    response: PlanVersionInfo,
  }),
  listPlanVersions: endpoint({
    method: 'get',
    path: '/api/office/plan/versions',
    summary: 'Versiones guardadas, de la más reciente a la más antigua',
    response: z.strictObject({ versions: z.array(PlanVersionInfo) }),
  }),
  getPlanVersion: endpoint({
    method: 'get',
    path: '/api/office/plan/versions/{version}',
    summary: 'Una versión concreta',
    params: VersionParam,
    response: PlanVersion,
  }),
  restorePlanVersion: endpoint({
    method: 'post',
    path: '/api/office/plan/versions/{version}/restore',
    summary: 'Recupera una versión antigua guardándola como nueva',
    params: VersionParam,
    response: PlanVersionInfo,
  }),
  getSnapshot: endpoint({
    method: 'get',
    path: '/api/office/snapshot',
    summary: 'Quién hay en la oficina y qué está haciendo cada agente',
    response: OfficeSnapshot,
  }),
  getReplayStart: endpoint({
    method: 'get',
    path: '/api/office/replay',
    summary: 'Cómo estaba la oficina al empezar un tramo, o una tarea, para repetirlo',
    query: z.strictObject({
      from: IsoDateTime.optional(),
      to: IsoDateTime.optional(),
      /** From when it was created until it was closed. It wins over the dates. */
      taskId: Id.optional(),
    }),
    response: ReplayStart,
  }),
  listEvents: endpoint({
    method: 'get',
    path: '/api/events',
    summary: 'Historial de eventos, para la repetición',
    query: z.strictObject({
      after: z.coerce.number().int().min(0).default(0),
      limit: z.coerce.number().int().min(1).max(500).default(200),
      from: IsoDateTime.optional(),
      to: IsoDateTime.optional(),
    }),
    response: EventPage,
  }),
}

/** Server-sent events: `id` is the sequence and `data` an `office-event/1`. Resumes on its own. */
export const EVENT_STREAM_PATH = '/api/events/stream'
/** Name of the SSE event that carries an `office-event/1`. */
export const EVENT_STREAM_NAME = 'office-event'
