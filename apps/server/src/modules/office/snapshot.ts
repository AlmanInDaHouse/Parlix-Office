import { agentWithoutDetails } from '@office/contracts'
import type { OfficeSnapshot, Session } from '@office/contracts/api'
import type { OrgTx } from '../../db/index.ts'
import { lastSequence } from '../../events/index.ts'
import { listAgentsLive } from '../agents/index.ts'
import { listDepartmentCards } from '../org/index.ts'
import { listPersonCards } from '../people/index.ts'
import { type ReadableTasks, sightOf } from './sight.ts'

/**
 * Must run in a `repeatable read` transaction: the sequence and the states have to be from the same
 * instant, or a change in between would be applied twice or never.
 *
 * It is cut for whoever looks at it, like its events.
 */
export async function readSnapshot(
  tx: OrgTx,
  who: Session,
  readableTasks: ReadableTasks,
): Promise<OfficeSnapshot> {
  const agents = await listAgentsLive(tx)
  const sees = await sightOf(
    tx,
    who,
    readableTasks,
    agents.map(({ taskId }) => taskId),
  )
  return {
    seq: await lastSequence(tx),
    at: new Date().toISOString(),
    departments: await listDepartmentCards(tx),
    agents: agents.map((agent) =>
      sees.state(agent.departmentId, agent.taskId) ? agent : agentWithoutDetails(agent),
    ),
    people: await listPersonCards(tx),
    devices: [],
  }
}
