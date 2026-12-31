import type { TaskCard, workEndpoints } from '@office/contracts/api'
import { and, desc, eq, isNotNull, isNull, type SQL, sql } from 'drizzle-orm'
import type * as z from 'zod'
import { isUuid } from '../../db/index.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { readableBy, toCards } from './read.ts'
import { task, taskDepartment, taskStep } from './tables.ts'

type TaskQuery = z.output<typeof workEndpoints.listTasks.query>

const VIEW = { open: isNull(task.closedAt), closed: isNotNull(task.closedAt), all: undefined }

/** The tasks that somebody can read, from the one that changed last. The next page goes on from a task. */
export function listTasks(
  context: OrgContext,
  { cursor, limit, status, view, departmentId, agentId }: TaskQuery,
): Promise<{ tasks: TaskCard[]; nextCursor: string | null }> {
  return context.run(
    async (tx) => {
      const rows = await tx
        .select({ row: task, position: POSITION })
        .from(task)
        .where(
          and(
            readableBy(context),
            VIEW[view],
            status && eq(task.status, status),
            departmentId === undefined ? undefined : hasGoneThrough(departmentId),
            agentId === undefined ? undefined : hasBeenOf(agentId),
            cursor === undefined ? undefined : isBefore(cursor),
          ),
        )
        .orderBy(desc(task.updatedAt), desc(task.id))
        // One more, which says whether there is anything left.
        .limit(limit + 1)
      const page = rows.slice(0, limit)
      const last = page.at(-1)
      return {
        tasks: await toCards(
          tx,
          page.map(({ row }) => row),
        ),
        nextCursor: last && rows.length > limit ? `${last.position}_${last.row.id}` : null,
      }
    },
    { readOnly: true, isolationLevel: 'repeatable read' },
  )
}

/** An id that is not one is just an id that nothing has. */
const hasGoneThrough = (id: string): SQL =>
  isUuid(id)
    ? sql`EXISTS (
        SELECT FROM ${taskDepartment}
        WHERE ${taskDepartment.taskId} = ${task.id} AND ${taskDepartment.departmentId} = ${id}
      )`
    : sql`false`
const hasBeenOf = (id: string): SQL =>
  isUuid(id)
    ? sql`EXISTS (
        SELECT FROM ${taskStep} WHERE ${taskStep.taskId} = ${task.id} AND ${taskStep.agentId} = ${id}
      )`
    : sql`false`

/** In microseconds, which is what Postgres keeps: rounded, a task could be read twice or never. */
const POSITION = sql<string>`(extract(epoch FROM ${task.updatedAt}) * 1000000)::bigint::text`

function isBefore(cursor: string): SQL {
  const [, position, id = ''] = cursor.match(/^(\d{1,17})_([0-9a-f-]{36})$/) ?? []
  if (position === undefined || !isUuid(id)) {
    throw new ApiFailure('invalid', 'Esa página de tareas no existe. Vuelve a la primera.')
  }
  const at = sql`'epoch'::timestamptz + ${position}::bigint * interval '1 microsecond'`
  return sql`(${task.updatedAt}, ${task.id}) < (${at}, ${id}::uuid)`
}
