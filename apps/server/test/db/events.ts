import type { OrgTx } from '../../src/db/index.ts'
import { type EventFilter, readEvents } from '../../src/events/index.ts'

/** What is written in the table, whole. Outside the tests nobody gets it without saying who reads. */
export async function readUncut(tx: OrgTx, filter: Partial<EventFilter> = {}) {
  const eventsFor = await readEvents(
    tx,
    { after: 0, limit: 1000, ...filter },
    async () => new Map(),
  )
  return eventsFor({ grants: [{ permission: 'work.read', departmentIds: null }] })
}
