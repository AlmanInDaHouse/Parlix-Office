import type { Session } from '@office/contracts/api'
import { and, asc, eq, exists, inArray, isNotNull, isNull } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { wakeFlow } from '../../flows/index.ts'
import { wakeOutgoing } from '../../outbox/index.ts'
import { findOrchestrator } from '../agents/index.ts'
import { actionsOf, openOf, resumeActions } from '../approvals/index.ts'
import { TASK_FLOW, TURN_FLOW } from './flows.ts'
import { tellMailWaiting } from './mails.ts'
import { readableTitles } from './read.ts'
import { task, taskStep } from './tables.ts'

// What `agents` needs to know about their work. It cannot ask for it, because work is done with it, so
// `http/server.ts` takes it there.

/**
 * Whoever stops agents, starts them again, moves them or deletes them calls it last, in the same transaction. The ones
 * that start again, which may be none, go on from where they were. And what had been left to be sent leaves, or begins
 * to wait for a person.
 */
export async function resumeWork(tx: OrgTx, agentIds: readonly string[]): Promise<void> {
  if (agentIds.length > 0) await wakeThem(tx, agentIds)
  // Also without any of them: what one that is not there any more had left can have been held by the same stop.
  await wakeOutgoing(tx)
  await tellMailWaiting(tx)
}

async function wakeThem(tx: OrgTx, agentIds: readonly string[]): Promise<void> {
  const turns = await tx
    .select({ turnId: taskStep.turnId })
    .from(taskStep)
    .where(
      and(
        inArray(taskStep.agentId, [...agentIds]),
        isNull(taskStep.finishedAt),
        isNotNull(taskStep.turnId),
      ),
    )
    .orderBy(asc(taskStep.turnId))
  for (const { turnId } of turns) if (turnId) await wakeFlow(tx, TURN_FLOW, turnId)
  await resumeActions(tx, agentIds)
  // Without the orchestrator nothing was handed out, in any of them. And without whoever reads the address, the mail of
  // clients has been left for a person, in theirs.
  const isAll = agentIds.includes(await findOrchestrator(tx))
  const isLeftByThem = exists(
    tx
      .select({ id: taskStep.id })
      .from(taskStep)
      .where(
        and(
          eq(taskStep.taskId, task.id),
          eq(taskStep.kind, 'assign'),
          isNotNull(taskStep.stopped),
          inArray(taskStep.agentId, [...agentIds]),
        ),
      ),
  )
  const open = await tx
    .select({ runId: task.runId })
    .from(task)
    .where(
      and(isNull(task.closedAt), isAll ? undefined : and(isNotNull(task.threadId), isLeftByThem)),
    )
    .orderBy(asc(task.runId))
  for (const { runId } of open) await wakeFlow(tx, TASK_FLOW, runId)
}

/**
 * The tasks for which an agent has something in its hands or in its queue, or has asked to do something that is not
 * done yet, the oldest first: what they are called, of those that somebody can read, and how many more there are.
 */
export async function workOfAgent(
  tx: OrgTx,
  session: Session,
  agentId: string,
): Promise<{ titles: string[]; others: number }> {
  const rows = await tx
    .select({ taskId: taskStep.taskId })
    .from(taskStep)
    .innerJoin(task, eq(task.id, taskStep.taskId))
    .where(and(eq(taskStep.agentId, agentId), isNull(taskStep.finishedAt), isNull(task.closedAt)))
    .orderBy(asc(taskStep.createdAt))
  const proposed = await actionsOf(tx, openOf([agentId]))
  const taskIds = [...new Set([...rows, ...proposed].map(({ taskId }) => taskId))]
  const readable = await readableTitles(tx, session, taskIds)
  const titles = taskIds.flatMap((id) => readable.get(id) ?? [])
  return { titles, others: taskIds.length - titles.length }
}
