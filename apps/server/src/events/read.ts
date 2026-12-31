import { OFFICE_EVENT_SCHEMA, OfficeEvent, withoutDetails } from '@office/contracts'
import { can, type EventPage, type Session } from '@office/contracts/api'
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

/**
 * The departments whose work each event tells, by its number. Decided when it is read and never kept with
 * it. One that is not here, or with none, is only for whoever reads the work of the whole company.
 */
export type DepartmentsOf = (
  tx: OrgTx,
  events: readonly OfficeEvent[],
) => Promise<ReadonlyMap<number, ReadonlySet<string>>>

/** The events as somebody can read them: all of them, and those that are not theirs without details. */
export type EventsFor = (reader: Pick<Session, 'grants'>) => OfficeEvent[]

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
  departmentsOf: DepartmentsOf,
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
  const departments = events.length > 0 ? await departmentsOf(tx, events) : new Map()
  return (reader) => {
    const reads = (departmentId: string | null) => can(reader, 'work.read', departmentId)
    const isTheirs = ({ seq }: OfficeEvent) =>
      reads(null) || [...(departments.get(seq) ?? [])].some(reads)
    return events.map((event) => (isTheirs(event) ? event : withoutDetails(event)))
  }
}

export async function readEventPage(
  tx: OrgTx,
  filter: EventFilter,
  { reader, departmentsOf }: { reader: Pick<Session, 'grants'>; departmentsOf: DepartmentsOf },
): Promise<EventPage> {
  const eventsFor = await readEvents(tx, filter, departmentsOf)
  return { events: eventsFor(reader), lastSeq: await lastSequence(tx) }
}
