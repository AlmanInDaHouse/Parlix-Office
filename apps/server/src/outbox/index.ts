import { and, eq, inArray, notInArray, type SQL, sql } from 'drizzle-orm'
import { accountOutbox } from '../accounts/tables.ts'
import type { OrgTx, RawTx } from '../db/index.ts'
import { messageIdOf } from './attempt.ts'
import { CANCELLED } from './box.ts'
import type { OutgoingMessage } from './message.ts'
import { outbox } from './tables.ts'

export type { Hold, Leaving } from './box.ts'
export { asText, composeMail, composeSubject, type MailDraft } from './compose.ts'
export type { OutgoingMessage } from './message.ts'
export { messageIdOf }

/**
 * The only way for something to leave the company (ADR 003).
 *
 * Nobody sends anything. It is written here in the `withOrg` transaction of the change that causes it, so
 * it leaves if the change is saved and not otherwise, and the worker sends it right after:
 *
 *   await database.withOrg(orgId, async (tx) => {
 *     await tx.update(action).set({ … })
 *     await enqueueOutgoing(tx, `mail.reply:${actionId}`, composeMail({ … }), { actionId })
 *   })
 *
 * The key says what is being sent. Repeating one adds nothing: that is what lets an action be done again
 * without writing twice to anyone. Returns whether it has been added. From then on nobody can change what it
 * says, which may be exactly what a person has approved.
 *
 * What cannot leave now is tried again, each time later, until it is `sent` or `failed`. One that was cut half
 * way is never sent again unless it is certain that it did not get there: if nobody can tell, it is
 * `doubtful` and a person decides, with `resolveOutgoing`. We would rather ask than write twice.
 *
 * To hold something back, the worker is given a `Hold` in main.ts: `holdStopped`, in `approvals`. It is asked about
 * each message right before sending it and again right before its last word, and what it holds stays `pending`, with
 * the reason where people see it.
 *
 * Whoever changes that answer calls `wakeOutgoing` in the transaction that changes it. And whoever cancels what
 * was going to be sent calls `discardOutgoing` in the one that cancels it.
 *
 * Whoever has to know afterwards which one it was gives its `id`: with `messageIdOf`, it is also what whoever gets
 * it says that they answer.
 */
export function enqueueOutgoing(
  tx: OrgTx,
  idempotencyKey: string,
  message: OutgoingMessage,
  its: { id?: string; actionId?: string } = {},
) {
  return addOnce(tx, sql`${outbox}`, idempotencyKey, message, its)
}

/** The same for the mail of an account, which may not have a company to write it in. */
export function enqueueAccountMail(tx: RawTx, idempotencyKey: string, message: OutgoingMessage) {
  return addOnce(tx, sql`${accountOutbox}`, idempotencyKey, message)
}

/** Looks again at what this company has waiting, once this is saved. */
export async function wakeOutgoing(tx: OrgTx): Promise<void> {
  const notice = sql`json_build_object('table', 'outbox', 'orgId', app.current_org())`
  await tx.execute(sql`SELECT pg_notify('work', ${notice}::text)`)
}

/**
 * Leaves unsent what these actions had to send, because nobody wants it any more: their task has been cancelled, or
 * it is going to be written again. What waits or has failed is `discarded` at once. Gives back those of which it is
 * certain that nothing has left nor will.
 *
 * With `stop`, one that is being sent stops before its last word, and if it was already too late it says that it has
 * left. One that is `doubtful` goes on being so, because it may have got there, but nobody can send it again. With
 * `leave`, neither of them is touched: whoever asks takes them for sent.
 */
export async function discardOutgoing(
  tx: OrgTx,
  actionIds: readonly string[],
  { isLeaving = 'stop' }: { isLeaving?: 'stop' | 'leave' } = {},
): Promise<string[]> {
  const isUpToOthers = sql`${outbox.status} IN ('sending', 'doubtful')`
  const isFrom = (ids: readonly string[]) => inArray(outbox.actionId, [...ids])
  const touched = await tx
    .update(outbox)
    .set({
      unwanted: true,
      status: sql`CASE WHEN ${isUpToOthers} THEN ${outbox.status} ELSE 'discarded' END`,
      detail: sql`CASE WHEN ${isUpToOthers} THEN ${outbox.detail} ELSE ${CANCELLED} END`,
    })
    .where(
      and(
        isFrom(actionIds),
        notInArray(outbox.status, ['sent', 'discarded']),
        isLeaving === 'leave' ? sql`NOT ${isUpToOthers}` : undefined,
      ),
    )
    .returning({ actionId: outbox.actionId })
  const rows = await tx
    .select({ actionId: outbox.actionId })
    .from(outbox)
    .where(isFrom(touched.flatMap(({ actionId }) => actionId ?? [])))
    .groupBy(outbox.actionId)
    .having(sql`bool_and(${outbox.status} = 'discarded')`)
  return rows.flatMap(({ actionId }) => actionId ?? [])
}

/** Which of these actions have something that could not leave, and that a person has not decided about yet. */
export async function failedOutgoing(tx: OrgTx, actionIds: readonly string[]): Promise<string[]> {
  const rows = await tx
    .select({ actionId: outbox.actionId })
    .from(outbox)
    .where(and(inArray(outbox.actionId, [...actionIds]), eq(outbox.status, 'failed')))
  return rows.flatMap(({ actionId }) => actionId ?? [])
}

/**
 * What a person decides about one that failed, or that nobody can tell how it went: that it did arrive, to
 * send it again or to leave it unsent. Says whether it was one of those: what has been cancelled is not sent
 * again. Who may decide it is for whoever calls this.
 *
 * With `isHeld`, also about one that is waiting, which cannot have arrived: whoever calls this says that it is not
 * going to leave by itself.
 */
export async function resolveOutgoing(
  tx: OrgTx,
  id: string,
  outcome: 'sent' | 'retry' | 'discard',
  { isHeld = false }: { isHeld?: boolean } = {},
): Promise<boolean> {
  const change = {
    sent: { status: 'sent', sentAt: sql`coalesce(attempted_at, now())`, detail: null },
    retry: { status: 'pending', notBefore: null, detail: null, insisted: true },
    discard: { status: 'discarded', notBefore: null },
  } as const
  const isWaiting = isHeld && outcome !== 'sent'
  const { rowCount } = await tx
    .update(outbox)
    .set(change[outcome])
    .where(
      and(
        eq(outbox.id, id),
        inArray(outbox.status, ['failed', 'doubtful', ...(isWaiting ? ['pending' as const] : [])]),
        outcome === 'retry' ? eq(outbox.unwanted, false) : undefined,
      ),
    )
  return rowCount === 1
}

async function addOnce(
  tx: RawTx,
  table: SQL,
  idempotencyKey: string,
  message: OutgoingMessage,
  { id, actionId }: { id?: string; actionId?: string } = {},
): Promise<boolean> {
  const content = sql`${JSON.stringify(message)}::jsonb`
  // The one of the accounts has no actions.
  const its = [
    ...(id ? [{ column: sql`, id`, value: sql`, ${id}` }] : []),
    ...(actionId ? [{ column: sql`, action_id`, value: sql`, ${actionId}` }] : []),
  ]
  const added = await tx.execute(sql`
    INSERT INTO ${table} (idempotency_key, message${sql.join(its.map(({ column }) => column))})
    VALUES (${idempotencyKey}, ${content}${sql.join(its.map(({ value }) => value))})
    ON CONFLICT DO NOTHING`)
  if (added.rowCount === 1) return true
  // Of one whose text has been forgotten, what is left has to be the same.
  const { rows } = await tx.execute<{ same: boolean }>(sql`
    SELECT message IN (${content}, ${content} || '{"text": "", "html": ""}') AS same
    FROM ${table} WHERE idempotency_key = ${idempotencyKey}`)
  if (!rows[0]?.same) {
    throw new Error(`La clave de envío «${idempotencyKey}» ya se usó con otro contenido`)
  }
  return false
}
