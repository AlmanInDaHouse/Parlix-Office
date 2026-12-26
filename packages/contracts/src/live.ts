import type { AgentLive } from './api/office.ts'
import type { OfficeEvent } from './office-event.ts'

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
