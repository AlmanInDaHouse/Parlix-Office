import { randomUUID } from 'node:crypto'
import type { OrgTx } from '../db/index.ts'
import { agent, agentState } from '../modules/agents/tables.ts'

/**
 * What every company starts with: its orchestrator, which exists once per company and receives all the
 * work. The rest (departments, people, agents, plan) is for the company to decide.
 */
export async function furnishCompany(tx: OrgTx) {
  const agentId = randomUUID()
  await tx.insert(agent).values({
    id: agentId,
    name: 'Orquestador',
    orchestrator: true,
    color: '#e0a11b',
  })
  await tx.insert(agentState).values({ agentId })
}
