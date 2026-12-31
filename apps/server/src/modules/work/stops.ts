import { and, asc, eq, inArray, isNotNull, isNull } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { wakeFlow } from '../../flows/index.ts'
import { findOrchestrator } from '../agents/index.ts'
import { TASK_FLOW, TURN_FLOW } from './flows.ts'
import { task, taskStep } from './tables.ts'

// What `agents` needs to know about their work. It cannot ask for it, because work is done with it, so
// `http/server.ts` takes it there.

/** Whoever starts these agents again calls it in the same transaction, and they go on from where they were. */
export async function resumeWork(tx: OrgTx, agentIds: readonly string[]): Promise<void> {
  if (agentIds.length === 0) return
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
  if (!agentIds.includes(await findOrchestrator(tx))) return
  // Without it nothing was handed out, in any of them.
  const open = await tx
    .select({ runId: task.runId })
    .from(task)
    .where(isNull(task.closedAt))
    .orderBy(asc(task.runId))
  for (const { runId } of open) await wakeFlow(tx, TASK_FLOW, runId)
}

/** The title of something that an agent has in its hands or in its queue, or null when it has nothing. */
export async function workOfAgent(tx: OrgTx, agentId: string): Promise<string | null> {
  const [found] = await tx
    .select({ title: task.title })
    .from(taskStep)
    .innerJoin(task, eq(task.id, taskStep.taskId))
    .where(and(eq(taskStep.agentId, agentId), isNull(taskStep.finishedAt), isNull(task.closedAt)))
    .orderBy(asc(taskStep.createdAt))
    .limit(1)
  return found?.title ?? null
}
