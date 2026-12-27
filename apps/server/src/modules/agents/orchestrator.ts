import { randomUUID } from 'node:crypto'
import type { OrgTx } from '../../db/index.ts'
import { agent, agentState } from './tables.ts'

/**
 * Every company has one and only one: it receives all the work and hands it out (R12). It is born with the
 * company, whose database role can write here but not read.
 */
export async function createOrchestrator(tx: OrgTx) {
  const agentId = randomUUID()
  await tx.insert(agent).values({
    id: agentId,
    name: 'Orquestador',
    orchestrator: true,
    color: '#e0a11b',
    instructions:
      'Recibes el trabajo, decides qué departamento lo hace y a qué responsabilidad se entrega. No haces el trabajo de los departamentos ni decides por las personas.',
  })
  await tx.insert(agentState).values({ agentId })
}
