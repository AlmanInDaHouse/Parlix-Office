import * as z from 'zod'
import { Action } from '../action.ts'
import { Id, IsoDateTime, JsonValue } from '../common.ts'
import { Handoff } from '../handoff.ts'
import { ApprovalResolvedEvent, EventActor, HandoffResolvedEvent } from '../office-event.ts'
import { endpoint } from './endpoint.ts'

// --- «Te esperan N cosas» (R7) ---------------------------------------------------------------

/** Something only a person can unblock. The list holds just what whoever asks is able to solve. */
export const WaitingItem = z.strictObject({
  kind: z.enum(['approval', 'handoff', 'question', 'outgoing_mail', 'stuck_task', 'budget_task']),
  /** Of the approval, the handoff, the question, the failed or doubtful mail, or the task. */
  id: Id,
  title: z.string(),
  detail: z.string().nullable(),
  taskId: Id.nullable(),
  /** The desk to go to. Null when it belongs to nobody in the office. */
  desk: z.strictObject({ type: z.enum(['agent', 'person']), id: Id }).nullable(),
  since: IsoDateTime,
  dueAt: IsoDateTime.nullable(),
})
export type WaitingItem = z.infer<typeof WaitingItem>

// --- Approvals (R24) -------------------------------------------------------------------------

/** SHA-256 of `canonicalActionContent`. Deciding sends it back, so nobody approves something else. */
export const ContentHash = z.string().regex(/^[0-9a-f]{64}$/)

export const ApprovalStatus = z.enum([
  'pending',
  ...ApprovalResolvedEvent.shape.data.shape.decision.unwrap().options,
])
export type ApprovalStatus = z.infer<typeof ApprovalStatus>

export const Approval = z
  .strictObject({
    id: Id,
    status: ApprovalStatus,
    agentId: Id,
    agentName: z.string(),
    departmentId: Id.nullable(),
    taskId: Id.nullable(),
    taskTitle: z.string().nullable(),
    /** What will be done, why and with which data. `previewOf` turns it into something to read. */
    action: Action,
    contentHash: ContentHash,
    /** Which rule of the gate asks for a person. `ruleText` says it in words. */
    rule: z.enum(['autonomy', 'new_recipient', 'rule_of_two']),
    ruleText: z.string(),
    /** Null once it is decided, both of them: with that time too, they would say how long somebody took (section 12). */
    requestedAt: IsoDateTime.nullable(),
    expiresAt: IsoDateTime.nullable(),
    decided: z
      .strictObject({
        by: EventActor,
        /** Null when another one took its place: that was when that one was asked for. */
        at: IsoDateTime.nullable(),
        note: z.string().nullable(),
      })
      .nullable(),
    /**
     * Whether what was approved has been done. Null while it has not, and always when nobody approved it. Of a mail,
     * `done` is that it was left in the outbox: how it went from there is in `listOutgoing`.
     */
    outcome: z
      .strictObject({
        status: z.enum(['done', 'failed']),
        /** For people: why it could not be. */
        detail: z.string().min(1).nullable(),
      })
      .refine(({ status, detail }) => (status === 'failed') === (detail !== null), {
        path: ['detail'],
        message: 'Lo que no ha podido ser dice por qué, y lo demás no lleva motivo',
      })
      .nullable(),
    /** The one that took its place, when the content changed. */
    supersededBy: Id.nullable(),
  })
  .refine(({ requestedAt, decided }) => (requestedAt === null) === (decided !== null), {
    path: ['requestedAt'],
    message: 'Cuándo se pidió se dice hasta que se decide, y después no',
  })
  .refine(({ expiresAt, decided }) => decided === null || expiresAt === null, {
    path: ['expiresAt'],
    message: 'Una aprobación decidida ya no caduca, y su plazo diría cuándo se pidió',
  })
  .refine(
    ({ decided, supersededBy }) =>
      decided === null || (decided.at === null) === (supersededBy !== null),
    {
      path: ['decided', 'at'],
      message: 'De la que tiene otra en su lugar no se dice cuándo fue, y de las demás sí',
    },
  )
  .refine(({ outcome, status }) => outcome === null || status === 'approved', {
    path: ['outcome'],
    message: 'Solo se hace lo que alguien ha aprobado',
  })
export type Approval = z.infer<typeof Approval>

const Note = z.string().trim().max(1000)
/** Of what the person had in front. If it is no longer the current content: `conflict`. */
const seen = { contentHash: ContentHash }

export const ApprovalDecision = z.discriminatedUnion('decision', [
  z.strictObject({ ...seen, decision: z.literal('approved'), note: Note.nullable() }),
  /** The agent may propose something else, and it needs to know what was wrong. */
  z.strictObject({ ...seen, decision: z.literal('rejected'), note: Note.min(1) }),
])
export type ApprovalDecision = z.infer<typeof ApprovalDecision>

export const ApprovalRevision = z.strictObject({
  contentHash: ContentHash,
  /** Only the arguments a person may touch; the server puts back the rest. */
  args: z.record(z.string(), JsonValue),
})
export type ApprovalRevision = z.infer<typeof ApprovalRevision>

// --- Handoffs (R5, R18) ----------------------------------------------------------------------

export const HandoffStatus = z.enum([
  'pending',
  ...HandoffResolvedEvent.shape.data.shape.outcome.unwrap().options,
])
export type HandoffStatus = z.infer<typeof HandoffStatus>

/** What the person may correct. Who was chosen and why belong to the orchestrator. */
export const HandoffCorrection = z.strictObject({
  summary: Handoff.shape.summary,
  missing: Handoff.shape.missing,
  client: Handoff.shape.client,
})
export type HandoffCorrection = z.infer<typeof HandoffCorrection>

export const HandoffCard = z
  .strictObject({
    id: Id,
    status: HandoffStatus,
    taskId: Id,
    taskTitle: z.string(),
    fromAgentId: Id,
    fromAgentName: z.string(),
    person: z.strictObject({ id: Id, name: z.string() }),
    responsibility: z.string(),
    /** As it was handed over. It never changes. */
    handoff: Handoff,
    correction: HandoffCorrection.nullable(),
    /** Null once it is answered, for the same reason as in an approval. */
    requestedAt: IsoDateTime.nullable(),
    resolved: z
      .strictObject({ by: EventActor, at: IsoDateTime, note: z.string().nullable() })
      .nullable(),
    /** The one that took its place, when the client wrote again before it was answered. */
    supersededBy: Id.nullable(),
  })
  .refine(({ requestedAt, resolved }) => (requestedAt === null) === (resolved !== null), {
    path: ['requestedAt'],
    message: 'Cuándo se entregó se dice hasta que se contesta, y después no',
  })
export type HandoffCard = z.infer<typeof HandoffCard>

export const HandoffAnswer = z.discriminatedUnion('outcome', [
  z.strictObject({ outcome: z.literal('accepted'), note: Note.nullable() }),
  z.strictObject({
    outcome: z.literal('corrected'),
    note: Note.nullable(),
    correction: HandoffCorrection,
  }),
  /** Back to the orchestrator, which needs to know why to do something better with it. */
  z.strictObject({ outcome: z.literal('returned'), note: Note.min(1) }),
])
export type HandoffAnswer = z.infer<typeof HandoffAnswer>

const approvalParams = z.strictObject({ approvalId: Id })
const handoffParams = z.strictObject({ handoffId: Id })
const page = {
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
}

export const decisionEndpoints = {
  listWaiting: endpoint({
    method: 'get',
    path: '/api/waiting',
    summary: 'Lo que espera a quien pregunta, de lo más urgente a lo menos',
    response: z.strictObject({ items: z.array(WaitingItem) }),
  }),
  listApprovals: endpoint({
    method: 'get',
    path: '/api/approvals',
    summary: 'Aprobaciones que puede ver quien pregunta',
    query: z.strictObject({
      ...page,
      view: z.enum(['pending', 'decided']).default('pending'),
      agentId: Id.optional(),
    }),
    response: z.strictObject({
      approvals: z.array(Approval),
      nextCursor: z.string().nullable(),
    }),
  }),
  getApproval: endpoint({
    method: 'get',
    path: '/api/approvals/{approvalId}',
    summary: 'Una aprobación, con lo que se va a hacer, por qué y con qué datos',
    params: approvalParams,
    response: Approval,
  }),
  decideApproval: endpoint({
    method: 'post',
    path: '/api/approvals/{approvalId}/decision',
    summary: 'Aprueba o rechaza exactamente lo que se ha enseñado',
    params: approvalParams,
    body: ApprovalDecision,
    response: Approval,
  }),
  reviseApproval: endpoint({
    method: 'post',
    path: '/api/approvals/{approvalId}/revision',
    summary: 'Cambia lo que se iba a hacer. Se cierra esta aprobación y se abre otra',
    params: approvalParams,
    body: ApprovalRevision,
    response: Approval,
  }),
  listHandoffs: endpoint({
    method: 'get',
    path: '/api/handoffs',
    summary: 'Traspasos que puede ver quien pregunta',
    query: z.strictObject({
      ...page,
      view: z.enum(['pending', 'resolved']).default('pending'),
      /** Mine or everybody's. Those of one particular person cannot be asked for (section 12). */
      whose: z.enum(['mine', 'all']).default('all'),
    }),
    response: z.strictObject({
      handoffs: z.array(HandoffCard),
      nextCursor: z.string().nullable(),
    }),
  }),
  getHandoff: endpoint({
    method: 'get',
    path: '/api/handoffs/{handoffId}',
    summary: 'Un traspaso con su tarjeta',
    params: handoffParams,
    response: HandoffCard,
  }),
  resolveHandoff: endpoint({
    method: 'post',
    path: '/api/handoffs/{handoffId}/answer',
    summary: 'Acepta, corrige o devuelve un traspaso',
    params: handoffParams,
    body: HandoffAnswer,
    response: HandoffCard,
  }),
}
