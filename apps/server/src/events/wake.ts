import { sql } from 'drizzle-orm'
import type { OrgTx } from '../db/index.ts'

/**
 * Makes every open channel of the company look again as soon as this transaction is saved, although
 * there is no event to send: whoever has just lost the access finds out then, not at the next beat.
 */
export async function wakeStreams(tx: OrgTx) {
  await tx.execute(
    sql`SELECT pg_notify('office_event', json_build_object('orgId', ${tx.orgId}::text, 'seq', 0)::text)`,
  )
}
