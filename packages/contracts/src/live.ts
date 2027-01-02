import type { AgentLive } from './api/office.ts'
import type { AgentState, EventActor, OfficeEvent } from './office-event.ts'

/** Nothing moves until a person answers, or approves it or not. */
export const waitsForPerson = (state: AgentState): boolean =>
  state === 'waiting_person' || state === 'waiting_approval'

/**
 * Since when an agent is as it is. While it waits for a person nobody is told, not even whoever runs
 * the company: it would be how long that person takes (section 12).
 */
export const sinceOf = <T>(state: AgentState, since: T): T | null =>
  waitsForPerson(state) ? null : since

/**
 * What an event changes in the office. The live view and the replay both go through here, and a
 * server test checks that applying every event gives the same state the database has.
 */
export function applyOfficeEvent(
  agents: readonly AgentLive[],
  event: OfficeEvent,
): readonly AgentLive[] {
  if (event.type !== 'agent.state') return agents
  const { data, target, taskId, at } = event
  return agents.map((agent) =>
    agent.agentId === target.id
      ? {
          ...agent,
          state: data.state,
          place: data.place,
          slow: data.slow,
          halted: data.halted,
          detail: data.detail,
          deadlineAt: data.deadlineAt,
          taskId,
          since: sinceOf(data.state, data.previous === data.state ? agent.since : at),
        }
      : agent,
  )
}

/** In place of an identifier that would let anyone tie two events together. */
const HIDDEN = 'oculto'
const SOMEBODY: EventActor = { type: 'person', id: null, label: 'Alguien' }

function anonymous(actor: EventActor): EventActor {
  if (actor.type === 'external') return { type: 'external', id: null, label: 'Un cliente' }
  return actor.type === 'person' || actor.type === 'user' ? SOMEBODY : actor
}

/**
 * The same event for somebody who cannot read the work it is about. The office moves exactly the
 * same, but no text comes with it: no client, no subject, no note. Neither does anything that ties
 * one event to another, nor what a task did next, nor by when somebody has to answer: with that
 * anyone could work out what a colleague did with what they were given and how long they took
 * (section 12).
 */
export function withoutDetails(event: OfficeEvent): OfficeEvent {
  const actor = anonymous(event.actor)
  switch (event.type) {
    case 'agent.state':
      return {
        ...event,
        actor,
        taskId: null,
        data: { ...event.data, detail: null, deadlineAt: deadlineOf(event.data) },
      }
    case 'task.created':
      return { ...event, actor, taskId: HIDDEN, data: { ...event.data, title: 'Una tarea' } }
    case 'task.step':
      // Always the same one. Its place in the task ties it to a card, and what kind it is says what
      // was answered: a task closes when somebody takes it and is planned again when they do not.
      return {
        ...event,
        actor,
        target: null,
        taskId: HIDDEN,
        data: {
          stepId: HIDDEN,
          index: 0,
          kind: 'work',
          title: 'Un paso de una tarea',
          status: 'done',
          summary: null,
          costUsd: 0,
        },
      }
    case 'handoff.requested':
      return {
        ...event,
        actor,
        taskId: HIDDEN,
        data: { ...event.data, handoffId: HIDDEN, summary: 'Un traspaso', dueAt: null },
      }
    case 'handoff.resolved':
      return {
        ...event,
        actor: SOMEBODY,
        target: null,
        taskId: HIDDEN,
        data: { handoffId: HIDDEN, outcome: null, note: null },
      }
    case 'approval.requested':
      return {
        ...event,
        actor,
        taskId: null,
        data: { ...event.data, approvalId: HIDDEN, reason: 'Una acción que pide permiso' },
      }
    case 'approval.resolved':
      return {
        ...event,
        actor: SOMEBODY,
        taskId: null,
        data: { approvalId: HIDDEN, decision: null, note: null },
      }
    case 'mail.received':
      return {
        ...event,
        actor,
        taskId: null,
        data: { threadId: HIDDEN, messageId: HIDDEN, from: 'Un cliente', subject: '' },
      }
    case 'mail.sent':
      return {
        ...event,
        actor,
        taskId: null,
        data: {
          threadId: HIDDEN,
          messageId: HIDDEN,
          to: 'Un cliente',
          subject: '',
          approvalId: null,
        },
      }
    case 'mail.changed':
      // Nor whose it is: two of the same agent would be when it began to wait for somebody and when they decided.
      return { ...event, target: null, taskId: null, data: { outgoingId: HIDDEN } }
    case 'budget.stopped':
      return { ...event, actor, taskId: null }
  }
}

/** An agent's deadline is its own. When it is waiting for a person, it is theirs. */
const deadlineOf = ({ state, deadlineAt }: Pick<AgentLive, 'state' | 'deadlineAt'>) =>
  state === 'waiting_person' ? null : deadlineAt

/** The same cut for the picture of the office. Applying cut events to it gives the cut picture. */
export const agentWithoutDetails = (agent: AgentLive): AgentLive => ({
  ...agent,
  detail: null,
  taskId: null,
  deadlineAt: deadlineOf(agent),
  since: sinceOf(agent.state, agent.since),
})
