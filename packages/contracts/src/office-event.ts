import * as z from 'zod'
import { ActionEffect } from './action.ts'
import { Id, IsoDateTime, Usd } from './common.ts'

export const OFFICE_EVENT_SCHEMA = 'office-event/1'

/**
 * R4. `slow` and `halted` travel next to the state because they can happen in more than one of them:
 * an agent can be stopped in any, and slow in any but `waiting_person`.
 */
export const AgentState = z.enum([
  'idle',
  'working',
  'waiting_approval',
  'waiting_person',
  'stuck',
  'budget_stopped',
  'done',
])
export type AgentState = z.infer<typeof AgentState>

/** Where the agent is right now. The scene walks it there; it never decides to move on its own. */
export const AgentPlace = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('desk') }),
  z.strictObject({ kind: z.literal('visiting'), type: z.enum(['agent', 'person']), id: Id }),
  z.strictObject({ kind: z.literal('room'), roomId: Id }),
])
export type AgentPlace = z.infer<typeof AgentPlace>

/** `label` is the name at that moment, so a replay still reads well after a rename or a removal. */
export const EventActor = z.strictObject({
  type: z.enum(['agent', 'person', 'user', 'system', 'external']),
  id: Id.nullable(),
  label: z.string().min(1).max(120),
})
export type EventActor = z.infer<typeof EventActor>

const TargetType = z.enum(['agent', 'person', 'department', 'organization'])
export const EventTarget = z.strictObject({ type: TargetType, id: Id })
export type EventTarget = z.infer<typeof EventTarget>

const targetOf = <T extends z.infer<typeof TargetType>>(...types: [T, ...T[]]) =>
  z.strictObject({ type: z.enum(types), id: Id })

const base = {
  schema: z.literal(OFFICE_EVENT_SCHEMA),
  /** Per company, without gaps, in commit order. It is also the SSE event id. */
  seq: z.int().min(1),
  at: IsoDateTime,
  actor: EventActor,
}
const ShortText = z.string().min(1).max(300)

/** The same rules as the refinements below, for whoever only has the JSON Schema. */
const waitsAtAPersonsDesk = {
  properties: {
    state: { const: 'waiting_person' },
    place: { properties: { type: { const: 'person' } }, required: ['type'] },
  },
}
const isSlowWaitingForAPerson = {
  properties: { state: { const: 'waiting_person' }, slow: { const: true } },
}

export const AgentStateEvent = z.strictObject({
  ...base,
  type: z.literal('agent.state'),
  target: targetOf('agent'),
  taskId: Id.nullable(),
  data: z
    .strictObject({
      state: AgentState,
      previous: AgentState.nullable(),
      place: AgentPlace,
      /** Past the expected time but still sending heartbeats: slow, not stuck. */
      slow: z.boolean(),
      /** Stopped by a person with the stop button (R26). */
      halted: z.boolean(),
      /** What the speech bubble says. */
      detail: ShortText.nullable(),
      deadlineAt: IsoDateTime.nullable(),
    })
    // It leaves the card and waits at its own desk. Standing there would show everybody how long
    // that person takes to answer (section 12).
    .refine(
      ({ state, place }) =>
        state !== 'waiting_person' || place.kind !== 'visiting' || place.type !== 'person',
      { path: ['place'], message: 'Un agente no espera en la mesa de una persona' },
    )
    // The work is with that person, so the one that goes slow would be them.
    .refine(({ state, slow }) => state !== 'waiting_person' || !slow, {
      path: ['slow'],
      message: 'Un agente que espera a una persona no va lento',
    })
    .meta({ not: { anyOf: [waitsAtAPersonsDesk, isSlowWaitingForAPerson] } }),
})

export const TaskCreatedEvent = z.strictObject({
  ...base,
  type: z.literal('task.created'),
  target: targetOf('agent', 'department').nullable(),
  taskId: Id,
  data: z.strictObject({
    title: ShortText,
    /** `agent`: a department agent that needs something from another one. */
    origin: z.enum(['mail', 'chat', 'person', 'agent']),
    budgetUsd: Usd,
  }),
})

export const TaskStepEvent = z.strictObject({
  ...base,
  type: z.literal('task.step'),
  target: targetOf('agent', 'department', 'person').nullable(),
  taskId: Id,
  data: z.strictObject({
    stepId: Id,
    index: z.int().min(0),
    kind: z.enum(['plan', 'assign', 'work', 'review', 'approval', 'handoff', 'close']),
    status: z.enum(['started', 'waiting', 'done', 'failed', 'skipped']),
    title: ShortText,
    summary: z.string().max(1000).nullable(),
    costUsd: Usd,
  }),
})

export const HandoffRequestedEvent = z.strictObject({
  ...base,
  type: z.literal('handoff.requested'),
  target: targetOf('person', 'agent'),
  taskId: Id,
  data: z.strictObject({
    handoffId: Id,
    fromAgentId: Id,
    summary: ShortText,
    dueAt: IsoDateTime.nullable(),
  }),
})

export const HandoffResolvedEvent = z.strictObject({
  ...base,
  type: z.literal('handoff.resolved'),
  /** Null, like the outcome, for whoever cannot read the work: see `withoutDetails`. */
  target: targetOf('person', 'agent').nullable(),
  taskId: Id,
  data: z.strictObject({
    handoffId: Id,
    /**
     * `superseded`: another card took its place, with newer data. `withdrawn`: it is no longer needed,
     * because the task was cancelled.
     */
    outcome: z
      .enum(['accepted', 'corrected', 'returned', 'expired', 'superseded', 'withdrawn'])
      .nullable(),
    note: z.string().max(1000).nullable(),
  }),
})

export const ApprovalRequestedEvent = z.strictObject({
  ...base,
  type: z.literal('approval.requested'),
  /** The agent that is waiting. Who may approve depends on roles, not on the event. */
  target: targetOf('agent'),
  taskId: Id.nullable(),
  data: z.strictObject({
    approvalId: Id,
    tool: z.string().min(1).max(80),
    effect: ActionEffect,
    reason: ShortText,
    expiresAt: IsoDateTime.nullable(),
  }),
})

export const ApprovalResolvedEvent = z.strictObject({
  ...base,
  type: z.literal('approval.resolved'),
  target: targetOf('agent'),
  taskId: Id.nullable(),
  data: z.strictObject({
    approvalId: Id,
    /**
     * `superseded`: the content changed after asking, so a new approval replaces this one.
     * `withdrawn`: nobody needs it any more, because a person took over or the task was cancelled.
     * Null for whoever cannot read the work.
     */
    decision: z.enum(['approved', 'rejected', 'expired', 'superseded', 'withdrawn']).nullable(),
    note: z.string().max(1000).nullable(),
  }),
})

export const MailReceivedEvent = z.strictObject({
  ...base,
  type: z.literal('mail.received'),
  target: targetOf('agent', 'department').nullable(),
  taskId: Id.nullable(),
  data: z.strictObject({
    threadId: Id,
    messageId: Id,
    from: ShortText,
    subject: z.string().max(300),
  }),
})

export const MailSentEvent = z.strictObject({
  ...base,
  type: z.literal('mail.sent'),
  target: targetOf('agent').nullable(),
  taskId: Id.nullable(),
  data: z.strictObject({
    threadId: Id,
    messageId: Id,
    to: ShortText,
    subject: z.string().max(300),
    approvalId: Id.nullable(),
  }),
})

/**
 * A mail on its way out has begun to wait for a person, or does not any more. It does not say which of the two, nor
 * whom it is for: whoever gets this asks for the list again, and that says what each one can see.
 */
export const MailChangedEvent = z.strictObject({
  ...base,
  type: z.literal('mail.changed'),
  /** Never whoever decided about it: with when it began to wait, it would say how long they took (section 12). */
  actor: EventActor.extend({ type: z.literal('system'), id: z.null() }),
  target: targetOf('agent').nullable(),
  taskId: Id.nullable(),
  data: z.strictObject({ outgoingId: Id }),
})

export const BudgetStoppedEvent = z.strictObject({
  ...base,
  type: z.literal('budget.stopped'),
  target: targetOf('agent', 'department', 'organization'),
  taskId: Id.nullable(),
  data: z.strictObject({
    scope: z.enum(['task', 'agent', 'department', 'day']),
    limitUsd: Usd,
    spentUsd: Usd,
  }),
})

export const OfficeEvent = z.discriminatedUnion('type', [
  AgentStateEvent,
  TaskCreatedEvent,
  TaskStepEvent,
  HandoffRequestedEvent,
  HandoffResolvedEvent,
  ApprovalRequestedEvent,
  ApprovalResolvedEvent,
  MailReceivedEvent,
  MailSentEvent,
  MailChangedEvent,
  BudgetStoppedEvent,
])
export type OfficeEvent = z.infer<typeof OfficeEvent>
export type OfficeEventType = OfficeEvent['type']
export type OfficeEventOf<T extends OfficeEventType> = Extract<OfficeEvent, { type: T }>

/** What a module hands over to be recorded; the database adds the sequence and the date. */
export type OfficeEventDraft = {
  [T in OfficeEventType]: Omit<OfficeEventOf<T>, 'schema' | 'seq' | 'at'>
}[OfficeEventType]
