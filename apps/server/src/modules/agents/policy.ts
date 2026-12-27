import type { OrganizationPolicy, PolicyLevel } from '@office/contracts/api'
import { eq } from 'drizzle-orm'
import { isUuid, type OrgTx } from '../../db/index.ts'
import { DEFAULT_POLICY, type Levels, toolsOf } from './limits.ts'
import { agent, agentGrant, policy } from './tables.ts'

export type AgentRow = typeof agent.$inferSelect

export interface Policies {
  organization: OrganizationPolicy
  /** Only the departments that say something of their own. */
  departments: ReadonlyMap<string, PolicyLevel>
}

export async function readPolicies(tx: OrgTx): Promise<Policies> {
  let organization = DEFAULT_POLICY
  const departments = new Map<string, PolicyLevel>()
  for (const { orgId: _, departmentId, ...level } of await tx.select().from(policy)) {
    if (departmentId) departments.set(departmentId, level)
    // The database makes sure that the one of the company says everything.
    else organization = level as OrganizationPolicy
  }
  return { organization, departments }
}

/** An agent with everything that applies to it, or null when there is no such agent. */
export async function readLevels(
  tx: OrgTx,
  agentId: string,
): Promise<{ agent: AgentRow; levels: Levels } | null> {
  if (!isUuid(agentId)) return null
  const [row] = await tx.select().from(agent).where(eq(agent.id, agentId))
  if (!row) return null
  const grants = await tx
    .select({ tool: agentGrant.tool })
    .from(agentGrant)
    .where(eq(agentGrant.agentId, agentId))
    .orderBy(agentGrant.tool)
  const tools = grants.map(({ tool }) => tool)
  return { agent: row, levels: levelsOf(row, tools, await readPolicies(tx)) }
}

export const levelsOf = (
  row: AgentRow,
  granted: Levels['agent']['tools'],
  { organization, departments }: Policies,
): Levels => ({
  organization,
  department: departments.get(row.departmentId ?? '') ?? null,
  agent: { ...row, tools: toolsOf(row, granted) },
})
