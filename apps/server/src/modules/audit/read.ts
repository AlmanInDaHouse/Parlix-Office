import type { AuditEntry, auditEndpoints } from '@office/contracts/api'
import { and, desc, eq, inArray, type SQL, sql } from 'drizzle-orm'
import type * as z from 'zod'
import { isUuid, type OrgTx } from '../../db/index.ts'
import { ApiFailure } from '../../http/failure.ts'
import { auditLog } from './tables.ts'

type AuditQuery = z.output<typeof auditEndpoints.listAudit.query>

/**
 * The log, from the latest entry back. `reach` is the departments whose entries can be read: what is of
 * no department in particular is only for whoever reads everything, which is null.
 *
 * There is no way to ask for one person (section 12): neither for what they did, nor for what others did
 * to their record or to their account.
 */
export async function readAudit(
  tx: OrgTx,
  { cursor, limit, topic, departmentId, taskId, subjectId, agentId }: AuditQuery,
  reach: readonly string[] | null,
): Promise<{ entries: AuditEntry[]; nextCursor: string | null }> {
  const rows = await tx
    .select({ entry: auditLog, position: POSITION })
    .from(auditLog)
    .where(
      and(
        reach ? inArray(auditLog.departmentId, reach.filter(isUuid)) : undefined,
        topic ? eq(auditLog.topic, topic) : undefined,
        departmentId ? isId(auditLog.departmentId, departmentId) : undefined,
        taskId ? isId(auditLog.taskId, taskId) : undefined,
        subjectId ? isSubject(subjectId) : undefined,
        agentId ? isDoneBy(agentId) : undefined,
        cursor === undefined ? undefined : isBefore(cursor),
      ),
    )
    .orderBy(desc(auditLog.at), desc(auditLog.id))
    // One more, which says whether there is anything left.
    .limit(limit + 1)
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  return {
    entries: page.map(({ entry }) => toEntry(entry)),
    nextCursor: last && rows.length > limit ? `${last.position}_${last.entry.id}` : null,
  }
}

/** An id that is not one is just an id that nothing has. */
const isId = (column: typeof auditLog.departmentId | typeof auditLog.taskId, id: string): SQL =>
  isUuid(id) ? eq(column, id) : sql`false`

const isSubject = (id: string) =>
  sql`${auditLog.subject} ->> 'id' = ${id}
    AND ${auditLog.subject} ->> 'type' NOT IN ('person', 'user')`
const isDoneBy = (agentId: string) =>
  sql`${auditLog.actor} ->> 'type' = 'agent' AND ${auditLog.actor} ->> 'id' = ${agentId}`

/** In microseconds, which is what Postgres keeps: rounded, an entry could be read twice or never. */
const POSITION = sql<string>`(extract(epoch FROM ${auditLog.at}) * 1000000)::bigint::text`

function isBefore(cursor: string): SQL {
  const [, position, id = ''] = cursor.match(/^(\d{1,17})_([0-9a-f-]{36})$/) ?? []
  if (position === undefined || !isUuid(id)) {
    throw new ApiFailure('invalid', 'Esa página del registro no existe. Vuelve a la primera.')
  }
  const at = sql`'epoch'::timestamptz + ${position}::bigint * interval '1 microsecond'`
  return sql`(${auditLog.at}, ${auditLog.id}) < (${at}, ${id}::uuid)`
}

const toEntry = (row: typeof auditLog.$inferSelect): AuditEntry => ({
  id: row.id,
  at: row.at.toISOString(),
  topic: row.topic,
  actor: row.actor,
  text: row.text,
  details: row.details,
  subject: row.subject,
  departmentId: row.departmentId,
  taskId: row.taskId,
  costUsd: row.costUsd === null ? null : Number(row.costUsd),
  approvedBy: row.approvedBy,
})
