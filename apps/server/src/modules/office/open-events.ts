import type { OfficeEvent } from '@office/contracts'
import { can, type Session } from '@office/contracts/api'
import type { OrgTx } from '../../db/index.ts'
import type { OpenEvents } from '../../events/index.ts'
import { listAgentsLive } from '../agents/index.ts'

/** Which of these tasks somebody can read. */
export type ReadableTasks = (
  tx: OrgTx,
  who: Session,
  taskIds: readonly string[],
) => Promise<Pick<ReadonlyMap<string, unknown>, 'has'>>

/**
 * What belongs to a task is for whoever can read the task, and for the department that it is sent to. Where the
 * agents in it are today does not count: to move one does not give away what it did, nor take it from anybody.
 * What is of no task is for the departments of those agents.
 *
 * How an agent is goes only by its own department, whatever it is doing it for, because so does the picture of
 * the office: if not, applying the events to it would not give the next one.
 */
export const openEvents =
  (readableTasks: ReadableTasks): OpenEvents =>
  async (tx, who, events) => {
    const reads = (departmentId: string | null | undefined) =>
      can(who, 'work.read', departmentId ?? null)
    if (reads(null)) return new Set(events.map(({ seq }) => seq))
    const agents = await listAgentsLive(tx)
    const ofAgent = new Map(agents.map(({ agentId, departmentId }) => [agentId, departmentId]))
    const ofTask = events.filter(({ type }) => type !== 'agent.state')
    const taskIds = new Set(ofTask.flatMap(({ taskId }) => taskId ?? []))
    const tasks = await readableTasks(tx, who, [...taskIds])

    const isOpen = (event: OfficeEvent) => {
      if (event.type === 'agent.state') return reads(ofAgent.get(event.target.id))
      if (event.target?.type === 'department' && reads(event.target.id)) return true
      if (event.taskId) return tasks.has(event.taskId)
      return agentsIn(event).some((id) => reads(ofAgent.get(id)))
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
