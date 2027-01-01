import { type Agent, can } from '@office/contracts/api'
import { asc, eq, type SQL } from 'drizzle-orm'
import { isUuid, type OrgTx } from '../../db/index.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { effectiveLimits } from './limits.ts'
import { orchestratorFirst } from './order.ts'
import { type AgentRow, levelsOf, readPolicies } from './policy.ts'
import { agent, agentGrant } from './tables.ts'
import { readSpentToday } from './usage.ts'

/**
 * Whether somebody can look into how an agent is set up: whoever reads the work of its department or can
 * change it. The orchestrator has no department, and it is of everybody who can ask it for something.
 */
export const canSee = (
  { session }: Pick<OrgContext, 'session'>,
  { departmentId, orchestrator }: Pick<AgentRow, 'departmentId' | 'orchestrator'>,
) =>
  can(session, 'work.read', departmentId) ||
  can(session, 'agents.edit', departmentId) ||
  (orchestrator && can(session, 'tasks.request'))

/** The ones that somebody can look into. */
export async function agentsSeenBy(
  tx: OrgTx,
  context: Pick<OrgContext, 'session'>,
): Promise<Set<string>> {
  const { id, departmentId, orchestrator } = agent
  const rows = await tx.select({ id, departmentId, orchestrator }).from(agent)
  return new Set(rows.filter((row) => canSee(context, row)).map((row) => row.id))
}

/** The agents with what really applies to each. The orchestrator first, and then by name. */
export async function readAgents(
  tx: OrgTx,
  { which, at = new Date() }: { which?: SQL; at?: Date } = {},
): Promise<Agent[]> {
  const rows = await tx.select().from(agent).where(which).orderBy(asc(agent.id))
  const grants = Map.groupBy(await tx.select().from(agentGrant), ({ agentId }) => agentId)
  const policies = await readPolicies(tx)
  const spent = await readSpentToday(tx, at)
  return rows
    .map((row) => {
      const levels = levelsOf(row, grants.get(row.id)?.map(({ tool }) => tool) ?? [], policies)
      const { orgId: _, createdAt: __, ...fields } = row
      return {
        ...fields,
        tools: [...levels.agent.tools],
        effective: effectiveLimits(levels),
        spentTodayUsd: spent.get(row.id) ?? 0,
        updatedAt: row.updatedAt.toISOString(),
      }
    })
    .toSorted(orchestratorFirst)
}

export async function readAgent(tx: OrgTx, agentId: string): Promise<Agent> {
  const [found] = isUuid(agentId) ? await readAgents(tx, { which: eq(agent.id, agentId) }) : []
  if (!found) throw noSuchAgent()
  return found
}

export const noSuchAgent = () => new ApiFailure('not_found', 'Ese agente no existe.')
