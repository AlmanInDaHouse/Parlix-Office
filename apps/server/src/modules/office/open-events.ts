import type { OfficeEvent } from '@office/contracts'
import type { OpenEvents } from '../../events/index.ts'
import { listAgentsLive } from '../agents/index.ts'
import { type ReadableTasks, sightOf } from './sight.ts'

/**
 * What belongs to a task is for whoever can read the task, and for the department that it is sent to. Where the
 * agents in it are today does not count: to move one does not give away what it did, nor take it from anybody.
 * What is of no task is for the departments of those agents. How an agent is has its own rule: see `sightOf`.
 */
export const openEvents =
  (readableTasks: ReadableTasks): OpenEvents =>
  async (tx, who, events) => {
    const sees = await sightOf(
      tx,
      who,
      readableTasks,
      events.map(({ taskId }) => taskId),
    )
    if (sees.isWhole) return new Set(events.map(({ seq }) => seq))
    const agents = await listAgentsLive(tx)
    const ofAgent = new Map(agents.map(({ agentId, departmentId }) => [agentId, departmentId]))

    const isOpen = (event: OfficeEvent) => {
      if (event.type === 'agent.state')
        return sees.state(ofAgent.get(event.target.id), event.taskId)
      if (event.target?.type === 'department' && sees.department(event.target.id)) return true
      if (event.taskId) return sees.task(event.taskId)
      return agentsIn(event).some((id) => sees.department(ofAgent.get(id)))
    }
    return new Set(events.filter(isOpen).map(({ seq }) => seq))
  }

function agentsIn(event: OfficeEvent): string[] {
  const from = event.type === 'handoff.requested' ? [event.data.fromAgentId] : []
  return [...from, event.actor, event.target].flatMap((one) => {
    if (typeof one === 'string') return [one]
    return one?.type === 'agent' && one.id ? [one.id] : []
  })
}
