import type { EventActor } from '@office/contracts'
import { and, asc, eq, or, type SQL } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { wakeFlow } from '../../flows/index.ts'
import { discardOutgoing } from '../../outbox/index.ts'
import { writeAudit } from '../audit/index.ts'
import { toldOf } from './audit-words.ts'
import { ACTION_FLOW } from './open.ts'
import { settle } from './settle.ts'
import { isOpen } from './so-far.ts'
import { action } from './tables.ts'

/**
 * Takes back what had been asked for and nobody wants any more, in the transaction of whoever decides that, who has
 * its tasks in hand. What a person had to look at or was waiting for its agent is not done; and what was done and has
 * not left the outbox does not leave. Of what has left, or may be leaving right now, there is nothing to take back.
 *
 * `isLeaving` is what to do with one that is being sent. `stop` cuts it if it is still in time, when nothing of it is
 * wanted. With `leave`, it is left alone and counts as having left: whoever is going to do it again cannot wait to
 * know, and it is better not to write than to write twice.
 */
export async function withdrawActions(
  tx: OrgTx,
  which: SQL | undefined,
  { by, why, isLeaving }: { by: EventActor; why: string; isLeaving: 'stop' | 'leave' },
): Promise<void> {
  const rows = await tx
    .select()
    .from(action)
    .where(and(which, or(isOpen, eq(action.outcome, 'done'))))
    .orderBy(asc(action.id))
    .for('update')
  const done = rows.flatMap(({ id, outcome }) => (outcome === 'done' ? id : []))
  const back = new Set(await discardOutgoing(tx, done, { isLeaving }))
  for (const row of rows) {
    if (row.outcome === 'done' && !back.has(row.id)) continue
    const after = await settle(tx, row, { status: 'withdrawn', by })
    await writeAudit(tx, {
      actor: by,
      action: 'approval.withdrawn',
      ...toldOf(after, 'withdrawn', [{ label: 'Por qué', value: why }]),
    })
    // It finds out that there is nothing left to do, and ends.
    if (row.outcome === null) await wakeFlow(tx, ACTION_FLOW, row.id)
  }
}
