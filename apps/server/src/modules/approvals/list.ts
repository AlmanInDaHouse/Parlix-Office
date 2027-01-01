import type { Approval, decisionEndpoints, Session } from '@office/contracts/api'
import { and, asc, desc, eq, inArray, isNotNull, ne, or, type SQL, sql } from 'drizzle-orm'
import type * as z from 'zod'
import { isUuid } from '../../db/index.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { toApprovals } from './read.ts'
import { action } from './tables.ts'
import type { TasksOfActions } from './tasks.ts'

type ApprovalQuery = z.output<typeof decisionEndpoints.listApprovals.query>

/** About which ones somebody can decide: the same as `mayDecide`, for many at once. */
export function decidableBy({ grants }: Pick<Session, 'grants'>): SQL {
  const own = grants.filter(({ permission }) => permission === 'approvals.decide')
  if (own.some(({ departmentIds }) => departmentIds === null)) return sql`true`
  const ids = own.flatMap(({ departmentIds }) => departmentIds ?? [])
  return ids.length > 0 ? inArray(action.departmentId, ids) : sql`false`
}

/**
 * In which order: what waits, from what has been waiting the longest; and what is decided, from the last. Of one that
 * is decided, its place says when that was, as the approval does, and never when it was asked for.
 */
const VIEW = {
  pending: { which: eq(action.status, 'pending'), at: action.requestedAt, order: asc, after: '>' },
  decided: { which: ne(action.status, 'pending'), at: action.decidedAt, order: desc, after: '<' },
} as const

/** The approvals that somebody can see: because they decide about them, or because they can read their task. */
export function listApprovals(
  context: OrgContext,
  { cursor, limit, view, agentId }: ApprovalQuery,
  tasks: Pick<TasksOfActions, 'titles' | 'isReadable' | 'isAskedBy'>,
): Promise<{ approvals: Approval[]; nextCursor: string | null }> {
  const { which, at, order, after } = VIEW[view]
  const { session } = context
  return context.run(
    async (tx) => {
      const rows = await tx
        // In microseconds, which is what Postgres keeps: rounded, one could be read twice or never.
        .select({
          row: action,
          place: sql<string>`(extract(epoch FROM ${at}) * 1000000)::bigint::text`,
        })
        .from(action)
        .where(
          and(
            which,
            // Without a rule, nobody has had to look at it.
            isNotNull(action.rule),
            or(decidableBy(session), tasks.isReadable(session, action.taskId)),
            agentId === undefined ? undefined : isFrom(agentId),
            cursor === undefined ? undefined : isPast(cursor, at, after),
          ),
        )
        .orderBy(order(at), order(action.id))
        // One more, which says whether there is anything left.
        .limit(limit + 1)
      const page = rows.slice(0, limit)
      const last = page.at(-1)
      const found = page.map(({ row }) => row)
      return {
        approvals: await toApprovals(tx, context, found, tasks),
        nextCursor: last && rows.length > limit ? `${last.place}_${last.row.id}` : null,
      }
    },
    { readOnly: true, isolationLevel: 'repeatable read' },
  )
}

/** An id that is not one is just an id that nothing has. */
const isFrom = (agentId: string) => (isUuid(agentId) ? eq(action.agentId, agentId) : sql`false`)

function isPast(
  cursor: string,
  at: typeof action.requestedAt | typeof action.decidedAt,
  after: '>' | '<',
): SQL {
  const [, place, id = ''] = cursor.match(/^(\d{1,17})_([0-9a-f-]{36})$/) ?? []
  if (place === undefined || !isUuid(id)) {
    throw new ApiFailure('invalid', 'Esa página de aprobaciones no existe. Vuelve a la primera.')
  }
  const moment = sql`'epoch'::timestamptz + ${place}::bigint * interval '1 microsecond'`
  return sql`(${at}, ${action.id}) ${sql.raw(after)} (${moment}, ${id}::uuid)`
}
