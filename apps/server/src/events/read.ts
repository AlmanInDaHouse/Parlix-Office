import { OFFICE_EVENT_SCHEMA, OfficeEvent, withoutDetails } from '@office/contracts'
import type { EventPage, Session } from '@office/contracts/api'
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

/** Which of these somebody can read whole, by their number. It is decided when they are read, and never kept. */
export type OpenEvents = (
  tx: OrgTx,
  who: Session,
  events: readonly OfficeEvent[],
) => Promise<ReadonlySet<number>>

/** The events as somebody can read them: all of them, and those that are not open to them without details. */
export type EventsFor = (tx: OrgTx, who: Session) => Promise<OfficeEvent[]>

/** By its seconds, because an ISO date can be in the year 0 and Postgres refuses to read it. */
const moment = (iso: string | undefined) =>
  sql`to_timestamp(${iso === undefined ? null : Date.parse(iso) / 1000}::float8)`

export async function lastSequence(tx: OrgTx): Promise<number> {
  const { rows } = await tx.execute<{ last_seq: string }>(sql`SELECT last_seq FROM event_counter`)
  return Number(rows[0]?.last_seq ?? 0)
}

/** There is no way to get them without saying for whom. */
export async function readEvents(
  tx: OrgTx,
  filter: EventFilter,
  openEvents: OpenEvents,
): Promise<EventsFor> {
  const { rows } = await tx.execute<EventRow>(sql`
    SELECT seq, at, type, actor, target, task_id, data
    FROM event
    WHERE seq > ${filter.after}
      AND (${moment(filter.from)} IS NULL OR at >= ${moment(filter.from)})
      AND (${moment(filter.to)} IS NULL OR at <= ${moment(filter.to)})
    ORDER BY seq
    LIMIT ${filter.limit}
  `)
  const events = rows.map((row) =>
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
  return async (now, who) => {
    if (events.length === 0) return []
    const open = await openEvents(now, who, events)
    return events.map((event) => (open.has(event.seq) ? event : withoutDetails(event)))
  }
}

export async function readEventPage(
  tx: OrgTx,
  filter: EventFilter,
  { who, openEvents }: { who: Session; openEvents: OpenEvents },
): Promise<EventPage> {
  const eventsFor = await readEvents(tx, filter, openEvents)
  return { events: await eventsFor(tx, who), lastSeq: await lastSequence(tx) }
}
