import { randomUUID } from 'node:crypto'
import type { TaskCard } from '@office/contracts/api'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { readOpenFlows, startFlow, wakeFlow } from '../../flows/index.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { dollars } from '../agents/index.ts'
import { ofTasks, withdrawActions } from '../approvals/index.ts'
import { enumerated, writeAudit } from '../audit/index.ts'
import { countAgain, TOO_MANY } from '../comms/index.ts'
import { toldOf } from './audit-words.ts'
import { TASK_FLOW, TURN_FLOW } from './flows.ts'
import { mayGiveMore, mayManage } from './may.ts'
import { isPending } from './questions.ts'
import { departmentsOf, findTask, toCard } from './read.ts'
import { saveTask, show } from './show.ts'
import {
  addStep,
  changeStep,
  type HeldTask,
  holdTask,
  holdTasks,
  isStandstill,
  lockTasks,
  toSummary,
} from './steps.ts'
import { question, type TaskRow, task, taskRound } from './tables.ts'
import { quoted } from './words.ts'

// What a person does with a task that is under way: cancelling it, or going on with one that was left for them.

/**
 * Ends a task with all that has come out of it. Whoever is doing something for it finds out through its event
 * and leaves it there; and those that are asleep are woken, or they would keep the queue of their agent.
 */
export function cancelTask(context: OrgContext, taskId: string): Promise<TaskCard> {
  return context.run(async (tx) => {
    const row = await findTask(tx, context, taskId)
    await requireSay(tx, context, row)
    const family = await lockFamily(tx, row.id)
    const all = await holdTasks(tx, family)
    const [first] = all
    if (!first) throw new ApiFailure('conflict', 'Esta tarea ya está cerrada.')
    const tooLate = await withdrawActions(tx, ofTasks(family), {
      by: context.actor,
      why: 'Se ha cancelado la tarea.',
      isLeaving: 'stop',
    })
    for (const held of all) {
      // One that was already closed says nothing else, so the one that somebody cancels says it in its place.
      const own = tooLate.filter(({ taskId }) => held === first || taskId === held.row.id)
      await cancel(tx, held, context, [...new Set(own.map(({ label }) => quoted(label)))])
    }
    // Once all of them are closed: an agent may have something of more than one.
    await show(tx, first)

    const turnIds = all.flatMap(({ steps }) => steps.flatMap(({ turnId }) => turnId ?? []))
    for (const turnId of turnIds.toSorted()) await wakeFlow(tx, TURN_FLOW, turnId)
    const runIds = all.map(({ row: { runId } }) => runId)
    // Whoever asked for this one was waiting for it, and has to do without.
    const [mother] = row.parentTaskId
      ? await tx.select({ runId: task.runId }).from(task).where(eq(task.id, row.parentTaskId))
      : []
    if (mother) runIds.push(mother.runId)
    for (const runId of runIds.toSorted()) await wakeFlow(tx, TASK_FLOW, runId)
    return toCard(tx, first.row)
  })
}

/**
 * An open task and all that have come out of it, if it is open. Those that are closed too: one closes as soon as
 * what it asked for is in the outbox, and from there it may not have left yet.
 */
async function lockFamily(tx: OrgTx, taskId: string): Promise<string[]> {
  const own = await lockTasks(tx, eq(task.id, taskId))
  if (own.length === 0) return []
  // Looked for with this one in hand: from here on nobody can ask for anything else from it.
  const daughters = await lockTasks(tx, eq(task.parentTaskId, taskId), { closedToo: true })
  return [...own, ...daughters]
}

/** `tooLate` is what it had asked for outside and could not be taken back. */
async function cancel(
  tx: OrgTx,
  held: HeldTask,
  { actor, session }: OrgContext,
  tooLate: readonly string[],
): Promise<void> {
  held.by = actor
  const { id: taskId } = held.row
  const left = enumerated(tooLate, '')
  await tx
    .update(question)
    .set({ status: 'withdrawn' })
    .where(and(eq(question.taskId, taskId), isPending))
  const now = new Date()
  const open = held.steps.filter(({ finishedAt }) => !finishedAt)
  for (const step of open) {
    // Taking it to somebody is done: they have it. Why one had been left, when it had, stays in it.
    const status = step.kind === 'assign' ? 'done' : 'skipped'
    await changeStep(tx, held, step, { status, stopped: null, finishedAt: now })
  }
  const ids = open.map(({ id }) => id)
  await tx.delete(taskRound).where(inArray(taskRound.stepId, ids))
  // It may not have had any step yet, and everybody has to get to know that it is over.
  await addStep(tx, held, {
    kind: 'close',
    status: 'skipped',
    title: 'Tarea cancelada',
    summary: toSummary(
      `La ha cancelado ${actor.label}.${left && ` No se ha podido retirar lo que ya había salido o estaba saliendo: ${left}.`}`,
    ),
    party: session.personId ? { type: 'person', id: session.personId, label: actor.label } : null,
    startedAt: now,
    finishedAt: now,
  })
  await saveTask(tx, held, { status: 'cancelled', assignee: null, isClosed: true })
  await writeAudit(tx, {
    actor,
    action: 'task.cancelled',
    ...toldOf(
      held.row,
      'cancelled',
      left ? [{ label: 'Qué no se ha podido retirar', value: left }] : [],
    ),
    departmentId: (await departmentsOf(tx, [taskId])).get(taskId)?.[0] ?? null,
  })
}

/**
 * Goes on with what was left for a person, from the last thing that was done: what it was given and what it had
 * already been answered are still there, so nobody pays twice for the same. An answer that nobody has taken in yet
 * is only in the turn that asked for it, so while that one is open, it is the one that goes on.
 */
export function resumeTask(
  context: OrgContext,
  taskId: string,
  { extraBudgetUsd }: { extraBudgetUsd: number | null },
): Promise<TaskCard> {
  return context.run(async (tx) => {
    const row = await findTask(tx, context, taskId)
    await requireSay(tx, context, row)
    const payerId = row.parentTaskId ?? row.id
    // The one that pays goes first: a mother is always taken before its daughters.
    if (row.parentTaskId) await tx.select().from(task).where(eq(task.id, payerId)).for('update')
    const held = await holdTask(tx, eq(task.id, row.id))
    const left = held?.steps.filter(({ stopped }) => stopped) ?? []
    if (!held || left.length === 0) {
      const message = held ? 'Esta tarea no está parada.' : 'Esta tarea ya está cerrada.'
      throw new ApiFailure('conflict', message)
    }
    if (extraBudgetUsd !== null) await giveMore(tx, context, payerId, extraBudgetUsd)
    // That is what it asks for: a person to look at it and say that it goes on.
    const { threadId } = held.row
    if (threadId && left.some(({ summary }) => summary === TOO_MANY)) await countAgain(tx, threadId)
    held.by = context.actor
    const open = await readOpenFlows(
      tx,
      TURN_FLOW,
      left.flatMap(({ turnId }) => turnId ?? []),
    )
    const [kept, started]: [string[], { turnId: string; agentId: string }[]] = [[], []]
    for (const step of left) {
      if (isStandstill(step)) {
        const finishedAt = new Date()
        await changeStep(tx, held, step, { status: 'skipped', stopped: null, finishedAt })
        continue
      }
      const isOpen = step.turnId !== null && open.has(step.turnId)
      const turnId = isOpen && step.turnId ? step.turnId : randomUUID()
      await changeStep(tx, held, step, { stopped: null, summary: null, tries: 0, turnId })
      if (isOpen) kept.push(turnId)
      else started.push({ turnId, agentId: step.agentId ?? '' })
    }
    const runBefore = held.row.runId
    const runId = randomUUID()
    await saveTask(tx, held, { runId })
    const more =
      extraBudgetUsd === null
        ? []
        : [{ label: 'Presupuesto que se añade', value: dollars(extraBudgetUsd) }]
    await writeAudit(tx, {
      actor: context.actor,
      action: 'task.resumed',
      ...toldOf(row, 'resumed', more),
      departmentId: (await departmentsOf(tx, [row.id])).get(row.id)?.[0] ?? null,
      data: { extraBudgetUsd },
    })
    await show(tx, held)
    for (const turnId of kept) await wakeFlow(tx, TURN_FLOW, turnId)
    // Another one in the place of the one that there was, which may have broken. If it is still there, it finds
    // out that this is not up to it any more, and ends.
    await wakeFlow(tx, TASK_FLOW, runBefore)
    for (const { turnId, agentId } of started) {
      await startFlow(tx, TURN_FLOW, turnId, { queue: agentId })
    }
    await startFlow(tx, TASK_FLOW, runId)
    return toCard(tx, held.row)
  })
}

async function requireSay(tx: OrgTx, context: OrgContext, row: TaskRow) {
  if (await mayManage(tx, context, row)) return
  throw new ApiFailure(
    'forbidden',
    'Solo puede hacerlo quien pidió la tarea, o quien puede encargar trabajo.',
  )
}

async function giveMore(tx: OrgTx, context: OrgContext, payerId: string, usd: number) {
  if (!(await mayGiveMore(tx, context, payerId))) {
    throw new ApiFailure('forbidden', 'No tienes permiso para dar más dinero a esta tarea.')
  }
  await tx
    .update(task)
    .set({ extraUsd: sql`${task.extraUsd} + ${usd}`, updatedAt: sql`clock_timestamp()` })
    .where(eq(task.id, payerId))
}
