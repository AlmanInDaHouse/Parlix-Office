import type { EventActor } from '@office/contracts'
import type { ApprovalStatus } from '@office/contracts/api'
import { eq, sql } from 'drizzle-orm'
import { isUuid, type OrgTx } from '../../db/index.ts'
import { recordEvent } from '../../events/index.ts'
import { type ActionRow, action } from './tables.ts'

export const PARLIX: EventActor = { type: 'system', id: null, label: 'Parlix Office' }

export async function findAction(tx: OrgTx, actionId: string): Promise<ActionRow | null> {
  if (!isUuid(actionId)) return null
  const [row] = await tx.select().from(action).where(eq(action.id, actionId))
  return row ?? null
}

/** As it is now, and nobody else can touch it until the transaction ends. Its task is taken before. */
export async function lockAction(tx: OrgTx, actionId: string): Promise<ActionRow> {
  const [row] = await tx.select().from(action).where(eq(action.id, actionId)).for('update')
  if (!row) throw new Error('La acción no está')
  return row
}

/**
 * Leaves it decided, by whoever it is, with its event when somebody had been asked. One that had been done and is
 * taken back from the outbox has not been done.
 */
export async function settle(
  tx: OrgTx,
  { id, rule, taskId, agentId }: ActionRow,
  {
    status,
    by,
    note = null,
    supersededBy = null,
  }: {
    status: Exclude<ApprovalStatus, 'pending'>
    by: EventActor
    note?: string | null
    supersededBy?: string | null
  },
): Promise<ActionRow> {
  const [row] = await tx
    .update(action)
    .set({
      status,
      decidedBy: by,
      decidedAt: sql`clock_timestamp()`,
      note,
      supersededBy,
      outcome: null,
      detail: null,
      carriedOutAt: null,
    })
    .where(eq(action.id, id))
    .returning()
  if (!row) throw new Error('La decisión no se ha guardado')
  if (rule !== null) {
    await recordEvent(tx, {
      type: 'approval.resolved',
      actor: by,
      target: { type: 'agent', id: agentId },
      taskId,
      data: { approvalId: id, decision: status, note },
    })
  }
  return row
}
