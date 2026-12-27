import { randomUUID } from 'node:crypto'
import type { ToolName } from '@office/contracts'
import { eq } from 'drizzle-orm'
import { ensureOrganization, isUuid, type OrgTx } from '../../src/db/index.ts'
import { agent, agentGrant, agentState, policy, usage } from '../../src/modules/agents/tables.ts'
import { department } from '../../src/modules/org/tables.ts'
import type { TestDatabase } from './harness.ts'

type AgentFields = Partial<typeof agent.$inferInsert> & { tools?: ToolName[] }

/** An agent as the database keeps it, without going through any route. */
export async function addAgent(tx: OrgTx, { tools = [], ...fields }: AgentFields) {
  const id = fields.id ?? randomUUID()
  const { departmentId = null } = fields
  await tx.insert(agent).values({
    name: `Agente ${id.slice(0, 8)}`,
    color: '#335577',
    orchestrator: departmentId === null,
    ...fields,
    id,
  })
  await tx.insert(agentState).values({ agentId: id })
  if (tools.length > 0)
    await tx.insert(agentGrant).values(tools.map((tool) => ({ agentId: id, tool })))
  return id
}

/** What whoever is about to change an agent had in front: when it was changed for the last time. */
export async function lastChange(tx: OrgTx, agentId: string) {
  const [row] = isUuid(agentId)
    ? await tx.select({ at: agent.updatedAt }).from(agent).where(eq(agent.id, agentId))
    : []
  return (row?.at ?? new Date()).toISOString()
}

/** Money that somebody has already spent. */
export const addSpending = (tx: OrgTx, fields: Partial<typeof usage.$inferInsert>) =>
  tx.insert(usage).values({
    agentId: randomUUID(),
    model: 'prueba',
    usd: 0,
    settled: true,
    at: new Date(),
    budgetTaskId: fields.taskId ?? null,
    ...fields,
  })

/** The limits of a level, whatever it was before. */
export async function setLimits(tx: OrgTx, fields: Partial<typeof policy.$inferInsert>) {
  const company = {
    autonomy: 'supervised',
    ceiling: 'autonomous',
    perTaskUsd: 0.25,
    perDayUsd: 2,
  } as const
  const values = { ...(fields.departmentId ? {} : company), ...fields }
  await tx
    .insert(policy)
    .values(values)
    .onConflictDoUpdate({ target: [policy.orgId, policy.departmentId], set: values })
}

/** A company with its orchestrator, two departments and one agent in each. There are no accounts. */
export async function agentCompany({ config, database }: TestDatabase) {
  const orgId = randomUUID()
  await ensureOrganization(config, { id: orgId, name: 'Taller', slug: orgId })
  const inCompany = <T>(run: (tx: OrgTx) => Promise<T>) => database.withOrg(orgId, run)
  const [sales, support] = [randomUUID(), randomUUID()]
  const agents = await inCompany(async (tx) => {
    await tx.insert(department).values([
      { id: sales, name: 'Ventas', color: '#aa5500' },
      { id: support, name: 'Soporte', color: '#0055aa' },
    ])
    return {
      orchestrator: await addAgent(tx, { name: 'Orquestador' }),
      seller: await addAgent(tx, { name: 'Agente de ventas', departmentId: sales }),
      helper: await addAgent(tx, { name: 'Agente de soporte', departmentId: support }),
    }
  })
  return { orgId, inCompany, sales, support, ...agents }
}
export type AgentCompany = Awaited<ReturnType<typeof agentCompany>>
