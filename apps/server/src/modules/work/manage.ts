import { randomUUID } from 'node:crypto'
import { can, type TaskCard } from '@office/contracts/api'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { startFlow, wakeFlow } from '../../flows/index.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { dollars } from '../agents/index.ts'
import { writeAudit } from '../audit/index.ts'
import { toldOf } from './audit-words.ts'
import { TASK_FLOW, TURN_FLOW } from './flows.ts'
import { departmentsOf, findTask, hasAskedForIt, toCard } from './read.ts'
import { saveTask, show } from './show.ts'
import { addStep, changeStep, type HeldTask, holdTask, isStandstill, toSummary } from './steps.ts'
import { question, type TaskRow, task, taskRound, taskStep } from './tables.ts'

// What a person does with a task that is under way: cancelling it, or going on with one that was left for them.

/**
 * Ends a task with all that has come out of it. Whoever is doing something for it finds out through its event
 * and leaves it there; and those that are asleep are woken, or they would keep the queue of their agent.
 */
export function cancelTask(context: OrgContext, taskId: string): Promise<TaskCard> {
  return context.run(async (tx) => {
    const row = await findTask(tx, context, taskId)
    await requireSay(tx, context, row)
    const all = await holdWithDaughters(tx, row.id)
    const [first] = all
    if (!first) throw new ApiFailure('conflict', 'Esta tarea ya está cerrada.')
    for (const held of all) await cancel(tx, held, context)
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

/** A task and the open ones that have come out of it, with everybody who has something to do with any of them. */
async function holdWithDaughters(tx: OrgTx, taskId: string): Promise<HeldTask[]> {
  const isOpen = isNull(task.closedAt)
  const take = (which: ReturnType<typeof eq>) =>
    tx
      .select({ id: task.id })
      .from(task)
      .where(and(which, isOpen))
      .orderBy(asc(task.id))
      .for('update')
  const own = await take(eq(task.id, taskId))
  if (own.length === 0) return []
  // Looked for with this one in hand: from here on nobody can ask for anything else from it.
  const ids = [...own, ...(await take(eq(task.parentTaskId, taskId)))].map(({ id }) => id)
  const rows = await tx
    .selectDistinct({ agentId: taskStep.agentId })
    .from(taskStep)
    .where(inArray(taskStep.taskId, ids))
  const agentIds = rows.flatMap(({ agentId }) => agentId ?? [])
  const all: HeldTask[] = []
  for (const id of ids) {
    const held = await holdTask(tx, eq(task.id, id), () => agentIds)
    if (held) all.push(held)
  }
  return all
}

async function cancel(tx: OrgTx, held: HeldTask, { actor, session }: OrgContext): Promise<void> {
  held.by = actor
  const { id: taskId } = held.row
  await tx
    .update(question)
    .set({ status: 'withdrawn' })
    .where(and(eq(question.taskId, taskId), eq(question.status, 'pending')))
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
    summary: toSummary(`La ha cancelado ${actor.label}.`),
    party: session.personId ? { type: 'person', id: session.personId, label: actor.label } : null,
    startedAt: now,
    finishedAt: now,
  })
  await saveTask(tx, held, { status: 'cancelled', assignee: null, isClosed: true })
  await writeAudit(tx, {
    actor,
    action: 'task.cancelled',
    ...toldOf(held.row, 'cancelled'),
    departmentId: (await departmentsOf(tx, [taskId])).get(taskId)?.[0] ?? null,
  })
}

/**
 * Goes on with what was left for a person, from the last thing that was done: what it was given and what it had
 * already been answered are still there, so nobody pays twice for the same.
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
    held.by = context.actor
    const turns: { before: string | null; turnId: string; agentId: string }[] = []
    for (const step of left) {
      if (isStandstill(step)) {
        const finishedAt = new Date()
        await changeStep(tx, held, step, { status: 'skipped', stopped: null, finishedAt })
        continue
      }
      const turnId = randomUUID()
      await changeStep(tx, held, step, { stopped: null, summary: null, tries: 0, turnId })
      turns.push({ before: step.turnId, turnId, agentId: step.agentId ?? '' })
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
    // Others in the place of all that there were, which may have broken or have nobody to do them. If one of
    // those is still there, it finds out that this is not up to it any more, and ends.
    for (const { before } of turns) if (before) await wakeFlow(tx, TURN_FLOW, before)
    await wakeFlow(tx, TASK_FLOW, runBefore)
    for (const { turnId, agentId } of turns) {
      await startFlow(tx, TURN_FLOW, turnId, { queue: agentId })
    }
    await startFlow(tx, TASK_FLOW, runId)
    return toCard(tx, held.row)
  })
}

/** Reading it is not enough: whoever only looks at how things are done does not decide which ones go on. */
async function requireSay(tx: OrgTx, context: OrgContext, row: TaskRow) {
  if (can(context.session, 'tasks.request') || (await hasAskedForIt(tx, context, row))) return
  throw new ApiFailure(
    'forbidden',
    'Solo puede hacerlo quien pidió la tarea, o quien puede encargar trabajo.',
  )
}

/**
 * It goes on top of every limit per task: the one of the company and those of each department. So whoever gives
 * it has to be able to change the budget of all those that this one and what has come out of it go through.
 */
async function giveMore(tx: OrgTx, { session }: OrgContext, payerId: string, usd: number) {
  const daughters = await tx
    .select({ id: task.id })
    .from(task)
    .where(eq(task.parentTaskId, payerId))
  const ids = [payerId, ...daughters.map(({ id }) => id)]
  const departments = [...(await departmentsOf(tx, ids)).values()].flat()
  const isAll = departments.length > 0 && departments.every((id) => can(session, 'budget.edit', id))
  if (!isAll && !can(session, 'budget.edit')) {
    throw new ApiFailure('forbidden', 'No tienes permiso para dar más dinero a esta tarea.')
  }
  await tx
    .update(task)
    .set({ extraUsd: sql`${task.extraUsd} + ${usd}`, updatedAt: sql`clock_timestamp()` })
    .where(eq(task.id, payerId))
}
