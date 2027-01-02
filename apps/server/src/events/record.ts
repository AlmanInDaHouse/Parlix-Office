import { OFFICE_EVENT_SCHEMA, OfficeEvent, type OfficeEventDraft } from '@office/contracts'
import { sql } from 'drizzle-orm'
import type { OrgTx } from '../db/index.ts'

const json = (value: unknown) => (value === null ? null : JSON.stringify(value))

/**
 * For whoever has to compare how everything is with what has been told: until the end of this transaction nobody else
 * writes an event of the company. Whoever calls it cannot wait for anything else afterwards, as after `recordEvent`.
 */
export const holdEvents = (tx: OrgTx) => tx.execute(sql`SELECT app.hold_events()`)

/**
 * Writes an event in the transaction of the change that causes it: both are saved or neither is.
 * The sequence comes from the database, and an event that breaks the contract undoes the change.
 */
export async function recordEvent(tx: OrgTx, draft: OfficeEventDraft): Promise<OfficeEvent> {
  const { rows } = await tx.execute<{ seq: string; at: Date | string }>(sql`
    SELECT seq, at FROM app.append_event(
      ${draft.type}, ${json(draft.actor)}::jsonb, ${json(draft.target)}::jsonb,
      ${draft.taskId}::uuid, ${json(draft.data)}::jsonb
    )
  `)
  const row = rows[0]
  if (!row) throw new Error('append_event no ha devuelto la secuencia')
  return OfficeEvent.parse({
    schema: OFFICE_EVENT_SCHEMA,
    seq: Number(row.seq),
    at: new Date(row.at).toISOString(),
    ...draft,
  })
}
