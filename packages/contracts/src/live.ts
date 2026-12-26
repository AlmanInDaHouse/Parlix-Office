import type { AgentLive } from './api/office.ts'
import type { OfficeEvent, OfficeEventOf } from './office-event.ts'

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
          since: data.previous === data.state ? agent.since : at,
        }
      : agent,
  )
}

const STEP_NAMES: Record<OfficeEventOf<'task.step'>['data']['kind'], string> = {
  plan: 'Planificar',
  assign: 'Repartir',
  work: 'Trabajar',
  review: 'Revisar',
  approval: 'Pedir permiso',
  handoff: 'Traspasar',
  close: 'Cerrar',
}

/**
 * The same event for somebody without access to its department. The office moves exactly the same,
 * but nobody reads a client's name, a subject or a note that is none of their business.
 */
export function withoutDetails(event: OfficeEvent): OfficeEvent {
  const actor =
    event.actor.type === 'external' ? { ...event.actor, label: 'Un cliente' } : event.actor
  switch (event.type) {
    case 'agent.state':
      return { ...event, actor, data: { ...event.data, detail: null } }
    case 'task.created':
      return { ...event, actor, data: { ...event.data, title: 'Una tarea' } }
    case 'task.step':
      return {
        ...event,
        actor,
        data: { ...event.data, title: STEP_NAMES[event.data.kind], summary: null },
      }
    case 'handoff.requested':
      return { ...event, actor, data: { ...event.data, summary: 'Un traspaso' } }
    case 'handoff.resolved':
      return { ...event, actor, data: { ...event.data, note: null } }
    case 'approval.requested':
      return { ...event, actor, data: { ...event.data, reason: 'Una acción que pide permiso' } }
    case 'approval.resolved':
      return { ...event, actor, data: { ...event.data, note: null } }
    case 'mail.received':
      return { ...event, actor, data: { ...event.data, from: 'Un cliente', subject: '' } }
    case 'mail.sent':
      return { ...event, actor, data: { ...event.data, to: 'Un cliente', subject: '' } }
    case 'budget.stopped':
      return { ...event, actor }
  }
}
