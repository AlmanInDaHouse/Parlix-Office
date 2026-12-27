import { OFFICE_EVENT_SCHEMA, OfficeEvent } from '@office/contracts'
import type { EventPage } from '@office/contracts/api'
import { sql } from 'drizzle-orm'
import type { OrgTx } from '../db/index.ts'

interface EventRow extends Record<string, unknown> {
  seq: string
  at: Date | string
  type: string
  actor: unknown
  target: unknown
  task_id: string | null
  data: unknown
}

export interface EventFilter {
  after: number
  limit: number
  from?: string | undefined
  to?: string | undefined
}

/** By its seconds, because an ISO date can be in the year 0 and Postgres refuses to read it. */
const moment = (iso: string | undefined) =>
  sql`to_timestamp(${iso === undefined ? null : Date.parse(iso) / 1000}::float8)`

export async function lastSequence(tx: OrgTx): Promise<number> {
  const { rows } = await tx.execute<{ last_seq: string }>(sql`SELECT last_seq FROM event_counter`)
  return Number(rows[0]?.last_seq ?? 0)
}

export async function readEvents(tx: OrgTx, filter: EventFilter): Promise<OfficeEvent[]> {
  const { rows } = await tx.execute<EventRow>(sql`
    SELECT seq, at, type, actor, target, task_id, data
    FROM event
    WHERE seq > ${filter.after}
      AND (${moment(filter.from)} IS NULL OR at >= ${moment(filter.from)})
      AND (${moment(filter.to)} IS NULL OR at <= ${moment(filter.to)})
    ORDER BY seq
    LIMIT ${filter.limit}
  `)
  return rows.map((row) =>
    OfficeEvent.parse({
      schema: OFFICE_EVENT_SCHEMA,
      seq: Number(row.seq),
      at: new Date(row.at).toISOString(),
      type: row.type,
      actor: row.actor,
      target: row.target,
      taskId: row.task_id,
      data: row.data,
    }),
  )
}

export async function readEventPage(tx: OrgTx, filter: EventFilter): Promise<EventPage> {
  return { events: await readEvents(tx, filter), lastSeq: await lastSequence(tx) }
}
