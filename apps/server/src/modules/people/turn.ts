import { sql } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import type { OrgContext } from '../../http/context.ts'

/**
 * Departments, responsibilities and records change one at a time in each company. Without it, deleting a
 * responsibility and saving a record that has it would wait for each other. It is taken before the lock of
 * the plan, never after.
 */
export const lockPeople = (tx: OrgTx) =>
  tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('people'), hashtext(${tx.orgId}))`)

/** `now` is whoever asks as they are when it is their turn: meanwhile they may have been left with less. */
export function changingPeople<T>(
  context: OrgContext,
  change: (tx: OrgTx, now: OrgContext) => Promise<T>,
): Promise<T> {
  return context.run(async (tx) => {
    await lockPeople(tx)
    return change(tx, await context.again(tx))
  })
}
