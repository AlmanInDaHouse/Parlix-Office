import type { OrgTx } from '../db/index.ts'
// Not through its index: that one reaches the plan, which reaches this file.
import { createOrchestrator } from '../modules/agents/orchestrator.ts'

/**
 * What every company starts with: its orchestrator, which exists once per company and receives all the
 * work. The rest (departments, people, agents, plan) is for the company to decide.
 */
export async function furnishCompany(tx: OrgTx) {
  await createOrchestrator(tx)
}
