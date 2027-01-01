import type { Autonomy, ToolName } from '@office/contracts'
import type { OrganizationPolicy, Policy, PolicyLevel } from '@office/contracts/api'
import { eq, sql } from 'drizzle-orm'
import { isUuid, type OrgTx } from '../../db/index.ts'
import { reachOf, requirePermission } from '../../http/api.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { writeAudit } from '../audit/index.ts'
import { listDepartmentCards } from '../org/index.ts'
import { changesInWords } from './audit-words.ts'
import { changesBetween } from './changes.ts'
import { nameOfDepartment } from './departments.ts'
import { refused } from './failures.ts'
import {
  above,
  beyond,
  beyondItself,
  DEFAULT_POLICY,
  effectiveLimits,
  forbiddenIn,
  inOrder,
  type Levels,
  NOTHING_OF_ITS_OWN,
  toolsOf,
} from './limits.ts'
import { inSpanish } from './order.ts'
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
  for (const { orgId: _, departmentId, ...row } of await tx.select().from(policy)) {
    const level = { ...row, forbiddenTools: inOrder(row.forbiddenTools) }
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
  return { agent: row, levels: levelsOf(row, await grantsOf(tx, agentId), await readPolicies(tx)) }
}

/** What the gate has to know of an agent, with each thing apart for it to say which one answers. */
export interface Powers {
  autonomy: Autonomy
  /** What it has been allowed to use. */
  granted: ReadonlySet<ToolName>
  /** What the company or its department do not let anybody use. */
  forbidden: ReadonlySet<ToolName>
}

/** As they are right now, or null when there is no such agent. */
export async function readPowers(tx: OrgTx, agentId: string): Promise<Powers | null> {
  const found = await readLevels(tx, agentId)
  if (!found) return null
  return {
    autonomy: effectiveLimits(found.levels).autonomy,
    granted: new Set(found.levels.agent.tools),
    forbidden: forbiddenIn(found.levels),
  }
}

/** What another module has to know of an agent to give it work, with all that limits it. Null when there is none. */
export async function readAgent(tx: OrgTx, agentId: string) {
  const found = await readLevels(tx, agentId)
  if (!found) return null
  const { autonomy, tools } = effectiveLimits(found.levels)
  const { id, name, departmentId } = found.agent
  return { id, name, departmentId, autonomy, tools }
}

/** What an agent has been allowed to use, whatever is said above. */
export async function grantsOf(tx: OrgTx, agentId: string) {
  const grants = await tx.select().from(agentGrant).where(eq(agentGrant.agentId, agentId))
  return grants.map(({ tool }) => tool)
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

/** The limits of the company, and those of every department that whoever asks can look into. */
export async function readPolicy(tx: OrgTx, context: OrgContext): Promise<Policy> {
  const reach = reachOf(context, 'audit.read')
  const { organization, departments } = await readPolicies(tx)
  const cards = await listDepartmentCards(tx)
  return {
    organization,
    departments: cards
      .filter(({ departmentId }) => reach === null || reach.includes(departmentId))
      .toSorted((one, other) => inSpanish(one.name, other.name))
      .map(({ departmentId }) => ({
        departmentId,
        ...(departments.get(departmentId) ?? NOTHING_OF_ITS_OWN),
      })),
  }
}

/** Changes the limits of a department or, with null, those of the whole company. */
export async function updatePolicy(
  context: OrgContext,
  departmentId: string | null,
  input: PolicyLevel,
): Promise<Policy> {
  // It says how much is spent and also what agents may do, and each of them has its own permission.
  requirePermission(context, 'budget.edit', departmentId)
  requirePermission(context, 'agents.edit', departmentId)
  return context.run(async (tx) => {
    const subject = await subjectOf(tx, context, departmentId)
    // One at a time, or what is left written that there was before would not be so.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('policy'), hashtext(${context.orgId}))`,
    )
    const { organization, departments } = await readPolicies(tx)
    const isOfAll = departmentId === null
    const before = isOfAll ? organization : (departments.get(departmentId) ?? NOTHING_OF_ITS_OWN)
    const after: PolicyLevel = { ...input, forbiddenTools: inOrder(input.forbiddenTools) }
    const issues = [
      ...beyondItself(after),
      ...(isOfAll ? [] : beyond(after, before, above(organization))),
    ]
    if (issues.length > 0) throw refused(issues)
    const changes = changesBetween(before, after)
    if (changes) {
      await tx
        .insert(policy)
        .values({ departmentId, ...after })
        .onConflictDoUpdate({ target: [policy.orgId, policy.departmentId], set: after })
      await writeAudit(tx, {
        topic: 'agents',
        actor: context.actor,
        action: 'policy.updated',
        text: `ha cambiado los límites de ${isOfAll ? 'toda la empresa' : subject.label}`,
        details: await changesInWords(tx, changes),
        subject,
        departmentId,
        data: changes,
      })
    }
    return readPolicy(tx, context)
  })
}

async function subjectOf(tx: OrgTx, { orgId, session }: OrgContext, departmentId: string | null) {
  if (departmentId === null) {
    return { type: 'organization', id: orgId, label: session.organization?.name ?? '' }
  }
  const label = await nameOfDepartment(tx, departmentId)
  if (label === null) throw new ApiFailure('not_found', 'Ese departamento no existe.')
  return { type: 'department', id: departmentId, label }
}
