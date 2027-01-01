import type { OfficeEvent } from '@office/contracts'
import type { OrgTx } from '../../db/index.ts'
import type { DepartmentsOf } from '../../events/index.ts'
import { listAgentsLive } from '../agents/index.ts'

/** The departments that each of these tasks has gone through. */
export type TaskDepartments = (
  tx: OrgTx,
  taskIds: readonly string[],
) => Promise<ReadonlyMap<string, readonly string[]>>

/**
 * Whose work each event tells: that of the agents in it, that of the department it is sent to and those
 * that its task has gone through. An agent without a department, or that is not there any more, adds none.
 *
 * How an agent is goes only by its own department, because so does the picture of the office: if not,
 * applying the events to it would not give the next one.
 */
export const departmentsOfEvents =
  (ofTasks: TaskDepartments): DepartmentsOf =>
  async (tx, events) => {
    const agents = await listAgentsLive(tx)
    const ofAgent = new Map(agents.map(({ agentId, departmentId }) => [agentId, departmentId]))
    const ofTask = await ofTasks(tx, [...new Set(events.flatMap(({ taskId }) => taskId ?? []))])
    return new Map(
      events.map((event) => {
        const own = agentsIn(event).flatMap((id) => ofAgent.get(id ?? '') ?? [])
        if (event.type === 'agent.state') return [event.seq, new Set(own)]
        const sentTo = event.target?.type === 'department' ? [event.target.id] : []
        const gone = ofTask.get(event.taskId ?? '') ?? []
        return [event.seq, new Set([...own, ...sentTo, ...gone])]
      }),
    )
  }

function agentsIn(event: OfficeEvent): (string | null)[] {
  if (event.type === 'agent.state') return [event.target.id]
  const from = event.type === 'handoff.requested' ? [event.data.fromAgentId] : []
  const named = [event.actor, event.target].flatMap((one) =>
    one?.type === 'agent' ? [one.id] : [],
  )
  return [...from, ...named]
}
