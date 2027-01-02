import type { WaitingItem } from '@office/contracts/api'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import type { OrgContext } from '../../http/context.ts'
import { mayAnswer, mayGiveMore, mayManage } from './may.ts'
import { isPending } from './questions.ts'
import { askedAs, readableBy } from './read.ts'
import { question, type TaskRow, task, taskStep } from './tables.ts'

/**
 * What waits for somebody in the tasks that they can read: a question that they can answer, and what has been left
 * half way, stuck or without money, when they can have it go on. Of a task that came out of another one as well.
 */
export async function waitingInTasks(tx: OrgTx, context: OrgContext): Promise<WaitingItem[]> {
  return [...(await waitingQuestions(tx, context)), ...(await leftTasks(tx, context))]
}

async function waitingQuestions(tx: OrgTx, context: OrgContext): Promise<WaitingItem[]> {
  const rows = await tx
    .select({ asked: question, row: task })
    .from(question)
    .innerJoin(task, eq(task.id, question.taskId))
    .where(and(isPending, isNull(task.closedAt), readableBy(context)))
    .orderBy(asc(question.askedAt))
  const items: WaitingItem[] = []
  for (const { asked, row } of rows) {
    const { about } = await askedAs(tx, asked)
    if (!(await mayAnswer(tx, context, row, about))) continue
    items.push({
      kind: 'question',
      id: asked.id,
      title: asked.text,
      detail: row.title,
      taskId: row.id,
      desk: { type: 'agent', id: asked.agentId },
      since: asked.askedAt.toISOString(),
      dueAt: null,
    })
  }
  return items
}

const KINDS = { stuck: 'stuck_task', budget_stopped: 'budget_task' } as const
type Left = TaskRow & { status: keyof typeof KINDS }

async function leftTasks(tx: OrgTx, context: OrgContext): Promise<WaitingItem[]> {
  const isLeft = inArray(task.status, Object.keys(KINDS) as (keyof typeof KINDS)[])
  const rows = (await tx
    .select()
    .from(task)
    .where(and(isLeft, isNull(task.closedAt), readableBy(context)))) as Left[]
  const items: WaitingItem[] = []
  for (const row of rows) {
    const payerId = row.parentTaskId ?? row.id
    const isTheirs =
      (await mayManage(tx, context, row)) &&
      // Going on without more money, it would stop at the same place.
      (row.status === 'stuck' || (await mayGiveMore(tx, context, payerId)))
    if (!isTheirs) continue
    const [step] = await tx
      .select()
      .from(taskStep)
      .where(and(eq(taskStep.taskId, row.id), eq(taskStep.stopped, row.status)))
      .orderBy(asc(taskStep.index))
    items.push({
      kind: KINDS[row.status],
      id: row.id,
      title: row.title,
      detail: step?.summary ?? null,
      taskId: row.id,
      desk: step?.agentId ? { type: 'agent', id: step.agentId } : null,
      since: row.updatedAt.toISOString(),
      dueAt: null,
    })
  }
  return items
}
