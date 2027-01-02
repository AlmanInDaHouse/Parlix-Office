import type { WaitingItem } from '@office/contracts/api'
import { and, eq, gt, sql } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import type { OrgContext } from '../../http/context.ts'
import { decidableBy } from './list.ts'
import { labelOf } from './so-far.ts'
import { action } from './tables.ts'
import type { TasksOfActions } from './tasks.ts'

/** What waits for somebody in another module, when whoever asks can solve it. */
export type Waiting = (tx: OrgTx, context: OrgContext) => Promise<WaitingItem[]>

/**
 * «Te esperan N cosas»: what whoever asks can unblock, and nothing that they can only look at. First what has a time,
 * by that time, and then what has been waiting the longest. What there is in the other modules comes from outside,
 * because they use this one.
 */
export function readWaiting(
  context: OrgContext,
  { tasks, others }: { tasks: Pick<TasksOfActions, 'titles'>; others: readonly Waiting[] },
): Promise<{ items: WaitingItem[] }> {
  return context.run(
    async (tx) => {
      const items = await waitingApprovals(tx, context, tasks)
      for (const waiting of others) items.push(...(await waiting(tx, context)))
      return { items: items.toSorted(byUrgency) }
    },
    { readOnly: true, isolationLevel: 'repeatable read' },
  )
}

const FAR = '9999'
const byUrgency = (one: WaitingItem, other: WaitingItem) =>
  compare(one.dueAt ?? FAR, other.dueAt ?? FAR) ||
  compare(one.since, other.since) ||
  compare(one.id, other.id)
const compare = (one: string, other: string) => (one === other ? 0 : one < other ? -1 : 1)

/** One whose time is over is not there, although nobody has written it down yet: nobody can approve it any more. */
async function waitingApprovals(
  tx: OrgTx,
  { session }: OrgContext,
  { titles }: Pick<TasksOfActions, 'titles'>,
): Promise<WaitingItem[]> {
  const rows = await tx
    .select()
    .from(action)
    .where(
      and(
        eq(action.status, 'pending'),
        gt(action.expiresAt, sql`clock_timestamp()`),
        decidableBy(session),
      ),
    )
  const readable = await titles(
    tx,
    session,
    rows.map(({ taskId }) => taskId),
  )
  return rows.map((row) => ({
    kind: 'approval',
    id: row.id,
    title: labelOf(row),
    detail: `Lo pide «${row.agentName}».`,
    taskId: readable.has(row.taskId) ? row.taskId : null,
    desk: { type: 'agent', id: row.agentId },
    since: row.requestedAt.toISOString(),
    dueAt: row.expiresAt.toISOString(),
  }))
}
