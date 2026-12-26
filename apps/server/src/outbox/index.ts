import { type SQL, sql } from 'drizzle-orm'
import { accountOutbox } from '../accounts/tables.ts'
import type { Accounts, OrgTx } from '../db/index.ts'
import type { OutgoingMessage } from './message.ts'
import { outbox } from './tables.ts'

export { composeMail, type MailDraft } from './compose.ts'
export type { OutgoingMessage, OutgoingState } from './message.ts'

/**
 * The only way for something to leave the company (ADR 003). It is written in the transaction of the
 * action that causes it and sent later by the worker. Repeating a key adds nothing: that is what lets
 * an action be retried without writing twice to anyone. Returns whether it has been added.
 */
export function enqueueOutgoing(tx: OrgTx, idempotencyKey: string, message: OutgoingMessage) {
  return addOnce(tx, sql`${outbox}`, idempotencyKey, message)
}

/** The same for the mail of an account, which may not have a company to write it in. */
export function enqueueAccountMail(
  { db }: Pick<Accounts, 'db'>,
  idempotencyKey: string,
  message: OutgoingMessage,
) {
  return addOnce(db, sql`${accountOutbox}`, idempotencyKey, message)
}

async function addOnce(
  db: Pick<OrgTx, 'execute'>,
  table: SQL,
  idempotencyKey: string,
  message: OutgoingMessage,
): Promise<boolean> {
  const content = JSON.stringify(message)
  const added = await db.execute(sql`
    INSERT INTO ${table} (idempotency_key, message) VALUES (${idempotencyKey}, ${content}::jsonb)
    ON CONFLICT DO NOTHING`)
  if (added.rowCount === 1) return true
  const { rows } = await db.execute<{ same: boolean }>(sql`
    SELECT message = ${content}::jsonb AS same FROM ${table}
    WHERE idempotency_key = ${idempotencyKey}`)
  if (!rows[0]?.same) {
    throw new Error(`La clave de envío «${idempotencyKey}» ya se usó con otro contenido`)
  }
  return false
}
