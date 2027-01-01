import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { recordEvent } from '../../events/index.ts'
import { startFlow } from '../../flows/index.ts'
import { findOrchestrator } from '../agents/index.ts'
import { TASK_FLOW } from './flows.ts'
import { type TaskRow, task } from './tables.ts'
import { firstLine } from './words.ts'

type NewTask = Pick<
  TaskRow,
  'request' | 'trusted' | 'dataUsed' | 'origin' | 'requestedBy' | 'budgetUsd'
> & { parentTaskId?: string; threadId?: string }

/** The only way in for work, whoever asks for it. It is saved with its event and with the flow that does it. */
export async function openTask(tx: OrgTx, fields: NewTask): Promise<TaskRow> {
  const id = randomUUID()
  const [row] = await tx
    .insert(task)
    .values({ ...fields, id, runId: id, title: firstLine(fields.request) })
    .returning()
  if (!row) throw new Error('La tarea no se ha guardado')
  await recordEvent(tx, {
    type: 'task.created',
    actor: fields.requestedBy,
    target: { type: 'agent', id: await findOrchestrator(tx) },
    taskId: id,
    data: { title: row.title, origin: row.origin, budgetUsd: row.budgetUsd },
  })
  await startFlow(tx, TASK_FLOW, id)
  return row
}

/** The ones that have come out of a task, the oldest first. */
export const daughtersOf = (tx: OrgTx, taskId: string) =>
  tx.select().from(task).where(eq(task.parentTaskId, taskId)).orderBy(task.createdAt, task.id)
