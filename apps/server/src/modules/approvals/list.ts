import type { Approval, decisionEndpoints, Session } from '@office/contracts/api'
import { and, asc, desc, eq, inArray, isNotNull, ne, or, type SQL, sql } from 'drizzle-orm'
import type * as z from 'zod'
import { isUuid, type OrgTx } from '../../db/index.ts'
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

/** In which order: what waits, from what has been waiting the longest; and what is decided, from the last. */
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
  const isSeen = and(
    // Without a rule, nobody has had to look at it.
    isNotNull(action.rule),
    or(decidableBy(session), tasks.isReadable(session, action.taskId)),
  )
  return context.run(
    async (tx) => {
      if (cursor !== undefined) await checkPlace(tx, and(isSeen, isNotNull(at)), cursor)
      const rows = await tx
        .select()
        .from(action)
        .where(
          and(
            which,
            isSeen,
            agentId === undefined ? undefined : isFrom(agentId),
            cursor === undefined ? undefined : isPast(cursor, at, after),
          ),
        )
        .orderBy(order(at), order(action.id))
        // One more, which says whether there is anything left.
        .limit(limit + 1)
      const page = rows.slice(0, limit)
      return {
        approvals: await toApprovals(tx, context, page, tasks),
        nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
      }
    },
    { readOnly: true, isolationLevel: 'repeatable read' },
  )
}

/** An id that is not one is just an id that nothing has. */
const isFrom = (agentId: string) => (isUuid(agentId) ? eq(action.agentId, agentId) : sql`false`)

/**
 * A page goes on from the last one of the page before, which is all that is said of it: with its time as well, it
 * would say of some of them what the approval does not. It may have been decided meanwhile, and it is still there.
 */
async function checkPlace(tx: OrgTx, isSeen: SQL | undefined, cursor: string): Promise<void> {
  const which = and(isUuid(cursor) ? eq(action.id, cursor) : sql`false`, isSeen)
  const [last] = await tx.select({ id: action.id }).from(action).where(which)
  if (!last) {
    throw new ApiFailure('invalid', 'Esa página de aprobaciones no existe. Vuelve a la primera.')
  }
}

const isPast = (
  cursor: string,
  at: typeof action.requestedAt | typeof action.decidedAt,
  after: '>' | '<',
) => sql`(${at}, ${action.id}) ${sql.raw(after)}
  (SELECT ${at}, ${action.id} FROM ${action} WHERE ${action.id} = ${cursor})`
