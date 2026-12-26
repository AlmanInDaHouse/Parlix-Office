import * as z from 'zod'
import { Action } from '../action.ts'
import { Id, IsoDateTime, JsonValue } from '../common.ts'
import { Handoff } from '../handoff.ts'
import { EventActor } from '../office-event.ts'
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

/** The same content, ready to be read. The server makes it from the action, never the agent. */
export const ActionPreview = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('mail'),
    threadId: Id.nullable(),
    to: z.string(),
    subject: z.string(),
    /** The sentence that says an AI is writing. Code adds it and nobody can edit it. */
    notice: z.string().nullable(),
    body: z.string(),
    signature: z.string(),
  }),
  z.strictObject({
    kind: z.literal('fields'),
    fields: z.array(z.strictObject({ label: z.string(), value: z.string() })),
  }),
])
export type ActionPreview = z.infer<typeof ActionPreview>

export const ApprovalStatus = z.enum(['pending', 'approved', 'rejected', 'expired', 'superseded'])
export type ApprovalStatus = z.infer<typeof ApprovalStatus>

export const Approval = z.strictObject({
  id: Id,
  status: ApprovalStatus,
  agentId: Id,
  agentName: z.string(),
  departmentId: Id.nullable(),
  taskId: Id.nullable(),
  taskTitle: z.string().nullable(),
  /** What will be done, why and with which data. */
  action: Action,
  contentHash: ContentHash,
  preview: ActionPreview,
  /** Which rule of the gate asks for a person. `ruleText` says it in words. */
  rule: z.enum(['autonomy', 'new_recipient', 'rule_of_two']),
  ruleText: z.string(),
  requestedAt: IsoDateTime,
  expiresAt: IsoDateTime.nullable(),
  decided: z
    .strictObject({ by: EventActor, at: IsoDateTime, note: z.string().nullable() })
    .nullable(),
  /** The one that took its place, when the content changed. */
  supersededBy: Id.nullable(),
})
export type Approval = z.infer<typeof Approval>

export const ApprovalDecision = z.strictObject({
  decision: z.enum(['approved', 'rejected']),
  /** Of what the person had in front. If it is no longer the current content: `conflict`. */
  contentHash: ContentHash,
  note: z.string().trim().max(1000).nullable(),
})
export type ApprovalDecision = z.infer<typeof ApprovalDecision>

export const ApprovalRevision = z.strictObject({
  contentHash: ContentHash,
  /** Only the arguments a person may touch; the server puts back the rest. */
  args: z.record(z.string(), JsonValue),
})
export type ApprovalRevision = z.infer<typeof ApprovalRevision>

// --- Handoffs (R5, R18) ----------------------------------------------------------------------

export const HandoffStatus = z.enum(['pending', 'accepted', 'corrected', 'returned', 'expired'])
export type HandoffStatus = z.infer<typeof HandoffStatus>

/** What the person may correct. Who was chosen and why belong to the orchestrator. */
export const HandoffCorrection = z.strictObject({
  summary: Handoff.shape.summary,
  missing: Handoff.shape.missing,
  client: Handoff.shape.client,
})
export type HandoffCorrection = z.infer<typeof HandoffCorrection>

export const HandoffCard = z.strictObject({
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
  requestedAt: IsoDateTime,
  resolved: z
    .strictObject({ by: EventActor, at: IsoDateTime, note: z.string().nullable() })
    .nullable(),
})
export type HandoffCard = z.infer<typeof HandoffCard>

const Note = z.string().trim().max(1000)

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
      personId: Id.optional(),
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
