import type { OfficeSnapshot } from '@office/contracts/api'
import type { OrgTx } from '../../db/index.ts'
import { lastSequence } from '../../events/index.ts'
import { listAgentsLive } from '../agents/index.ts'
import { listDepartmentCards } from '../org/index.ts'
import { listPersonCards } from '../people/index.ts'

/**
 * Must run in a `repeatable read` transaction: the sequence and the states have to be from the same
 * instant, or a change in between would be applied twice or never.
 */
export async function readSnapshot(tx: OrgTx): Promise<OfficeSnapshot> {
  return {
    seq: await lastSequence(tx),
    at: new Date().toISOString(),
    departments: await listDepartmentCards(tx),
    agents: await listAgentsLive(tx),
    people: await listPersonCards(tx),
    devices: [],
  }
}
