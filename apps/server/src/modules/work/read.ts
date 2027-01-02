import type { Question, Session, TaskCard, TaskDetail, TaskStep } from '@office/contracts/api'
import { and, asc, eq, inArray, or, type SQL, sql } from 'drizzle-orm'
import { alias, type PgColumn } from 'drizzle-orm/pg-core'
import { isUuid, type OrgTx } from '../../db/index.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { costOfSteps, costOfTask, hasContext } from '../agents/index.ts'
import { approvalIdsOf } from '../approvals/index.ts'
import { threadsOpenTo } from '../comms/index.ts'
import { documentsOfTask, documentsOpenTo, reachOfReader } from '../knowledge/index.ts'
import { listDepartmentCards } from '../org/index.ts'
import { listDuties } from '../people/index.ts'
import { daughtersOf } from './open.ts'
import { stepsOf } from './steps.ts'
import {
  type QuestionRow,
  question,
  type StepRow,
  type TaskRow,
  task,
  taskDepartment,
} from './tables.ts'

type Reader = Pick<OrgContext, 'session'>

/**
 * Which tasks somebody can read, and there is no other place that says it: whoever asked for it, whoever is given
 * it and whoever may read the work of some department that it has gone through. Nothing, for whoever reads all.
 * It is a condition and not a function because lists and events need it too, for many tasks at once.
 */
export function readableBy(context: Reader): SQL | undefined {
  const reach = reachOfReader(context)
  if (reach === null) return undefined
  const { personId } = context.session
  return or(
    askedBy(context),
    personId ? isThat(task.assignee, 'person', personId) : undefined,
    sql`EXISTS (
      SELECT FROM ${taskDepartment}
      WHERE ${taskDepartment.taskId} = ${task.id} AND ${inArray(taskDepartment.departmentId, reach)}
    )`,
  )
}

/**
 * What comes out of a task is also of whoever asked for that one: they are waiting for it, and it may be waiting
 * for them.
 */
function askedBy({ session: { user } }: Reader): SQL | undefined {
  const mother = alias(task, 'mother')
  return or(
    isThat(task.requestedBy, 'user', user.id),
    sql`EXISTS (
      SELECT FROM ${task} AS ${mother}
      WHERE ${mother.id} = ${task.parentTaskId} AND ${isThat(mother.requestedBy, 'user', user.id)}
    )`,
  )
}

/** The type too: nothing says that an account and an agent cannot have the same id. */
const isThat = (who: PgColumn, type: 'user' | 'person', id: string) =>
  sql`(${who} ->> 'type' = ${type} AND ${who} ->> 'id' = ${id})`

export async function hasAskedForIt(
  tx: OrgTx,
  context: Reader,
  { id }: Pick<TaskRow, 'id'>,
): Promise<boolean> {
  const isIt = and(eq(task.id, id), askedBy(context))
  return (await tx.select({ id: task.id }).from(task).where(isIt)).length > 0
}

/** The same, for the rows of somebody else that say which task they came out of. */
export function askedForTask(session: Session, taskId: PgColumn): SQL {
  return sql`EXISTS (SELECT FROM ${task} WHERE ${task.id} = ${taskId} AND ${askedBy({ session })})`
}

/** Whoever cannot read a task gets the same as if there were none: not even that is told. */
export async function findTask(tx: OrgTx, context: Reader, taskId: string): Promise<TaskRow> {
  const isIt = and(eq(task.id, taskId), readableBy(context))
  const [row] = isUuid(taskId) ? await tx.select().from(task).where(isIt) : []
  if (!row) throw new ApiFailure('not_found', 'Esa tarea no existe, o no puedes verla.')
  return row
}

/** The same, for the rows of somebody else that say which task they are of. */
export function readableTask(session: Session, taskId: PgColumn): SQL {
  const isReadable = readableBy({ session })
  if (!isReadable) return sql`true`
  return sql`EXISTS (SELECT FROM ${task} WHERE ${task.id} = ${taskId} AND ${isReadable})`
}

/** What these tasks are called, of those that somebody can read. The rest are not in it. */
export async function readableTitles(
  tx: OrgTx,
  session: Session,
  taskIds: readonly string[],
): Promise<Map<string, string>> {
  if (taskIds.length === 0) return new Map()
  const rows = await tx
    .select({ id: task.id, title: task.title })
    .from(task)
    .where(and(inArray(task.id, [...taskIds]), readableBy({ session })))
  return new Map(rows.map(({ id, title }) => [id, title]))
}

/** The departments that each of these tasks has gone through, in order. */
export async function departmentsOf(
  tx: OrgTx,
  taskIds: readonly string[],
): Promise<Map<string, string[]>> {
  const { taskId, departmentId, place } = taskDepartment
  const rows = await tx
    .select({ taskId, departmentId })
    .from(taskDepartment)
    .where(inArray(taskId, [...taskIds]))
    .orderBy(asc(place))
  const all = new Map<string, string[]>(taskIds.map((id) => [id, []]))
  for (const row of rows) all.get(row.taskId)?.push(row.departmentId)
  return all
}

export async function toCards(tx: OrgTx, rows: readonly TaskRow[]): Promise<TaskCard[]> {
  const departments = await departmentsOf(
    tx,
    rows.map(({ id }) => id),
  )
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    status: row.status,
    origin: row.origin,
    requestedBy: row.requestedBy,
    parentTaskId: row.parentTaskId,
    assignee: row.assignee,
    departmentIds: departments.get(row.id) ?? [],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    closedAt: row.closedAt?.toISOString() ?? null,
  }))
}
export async function toCard(tx: OrgTx, row: TaskRow): Promise<TaskCard> {
  const [card] = await toCards(tx, [row])
  if (!card) throw new Error('La tarea no está')
  return card
}

export function readTask(context: OrgContext, taskId: string): Promise<TaskDetail> {
  return context.run(
    async (tx) => {
      const row = await findTask(tx, context, taskId)
      const { threadId } = row
      const asked = await tx
        .select()
        .from(question)
        .where(eq(question.taskId, row.id))
        .orderBy(asc(question.askedAt))
      const payer = await payerOf(tx, row)
      const daughters = await daughtersOf(tx, row.id)
      const readable = await readableTitles(
        tx,
        context.session,
        daughters.map(({ id }) => id),
      )
      const documents = await documentsOfTask(tx, row.id)
      const open = await documentsOpenTo(
        tx,
        context,
        documents.map(({ id }) => id),
        askedForTask,
      )
      const steps = await stepsOf(tx, row.id)
      const questions: Question[] = []
      for (const one of asked) questions.push(await toQuestion(tx, one))
      return {
        task: await toCard(tx, row),
        // What can be spent is one and the same, whichever of them does it.
        budgetUsd: payer.budgetUsd + payer.extraUsd,
        spentUsd: await costOfTask(tx, { id: row.id, isPayer: row.parentTaskId === null }),
        request: { text: row.request, trusted: row.trusted },
        budgetStop: steps.find(({ stopped }) => stopped === 'budget_stopped')?.budgetStop ?? null,
        steps: await readSteps(tx, steps),
        questions,
        approvalIds: await approvalIdsOf(tx, row.id),
        // Spec 303.
        handoffIds: [],
        children: (await toCards(tx, daughters))
          .filter(({ id }) => readable.has(id))
          .map(({ id, title, status, departmentIds }) => ({ id, title, status, departmentIds })),
        // Whoever reads the task reads its thread too: it goes through all the departments that the task does.
        threadId:
          threadId && (await threadsOpenTo(tx, context, [threadId])).has(threadId)
            ? threadId
            : null,
        documents: documents.map((one) => ({ ...one, title: open.get(one.id) ?? null })),
        result: row.result,
      }
    },
    // All of it as it was at the same moment.
    { readOnly: true, isolationLevel: 'repeatable read' },
  )
}

/** The task that pays for this one: itself or the one that it came out of. */
export async function payerOf(tx: OrgTx, row: TaskRow): Promise<TaskRow> {
  if (!row.parentTaskId) return row
  const [mother] = await tx.select().from(task).where(eq(task.id, row.parentTaskId))
  if (!mother) throw new Error('No está la tarea de la que salió')
  return mother
}

async function readSteps(tx: OrgTx, steps: readonly StepRow[]): Promise<TaskStep[]> {
  const ids = steps.map(({ id }) => id)
  const costs = await costOfSteps(tx, ids)
  const given = await hasContext(tx, ids)
  return steps.map((step) => {
    const isOfPerson = step.party?.type === 'person'
    return {
      id: step.id,
      index: step.index,
      kind: step.kind,
      status: step.status,
      title: step.title,
      summary: step.summary,
      by: step.party,
      costUsd: costs.get(step.id) ?? 0,
      startedAt: isOfPerson ? null : (step.startedAt?.toISOString() ?? null),
      finishedAt: step.finishedAt?.toISOString() ?? null,
      hasContext: given.has(step.id),
    }
  })
}

/** What can be answered to a question. Code makes the list each time, with what there is by then. */
async function optionsOf(
  tx: OrgTx,
  { id, about, suggestions }: QuestionRow,
): Promise<Question['options']> {
  switch (about) {
    case 'responsibility': {
      const departments = new Map(
        (await listDepartmentCards(tx)).map(({ departmentId, name }) => [departmentId, name]),
      )
      // Without saying who has each one: it is about what this is, and not about people.
      return (await listDuties(tx)).map(({ id, name, description, departmentId }) => ({
        id,
        label: name,
        detail:
          [departments.get(departmentId ?? ''), description].filter(Boolean).join(' · ') || null,
      }))
    }
    case 'information':
      return suggestions.map((label, index) => ({ id: `${id}_${index + 1}`, label, detail: null }))
    case 'person':
      throw new Error('Quién se encarga se pregunta con los traspasos: llega con la spec 303.')
  }
}

/**
 * What is asked and what can be chosen, as things are now. Of what responsibility it is cannot be chosen when there
 * is none any more, and then it is asked as anything else: in words.
 */
export async function askedAs(
  tx: OrgTx,
  row: QuestionRow,
): Promise<Pick<Question, 'about' | 'options'>> {
  const isPending = row.status === 'pending'
  // Once it is answered there is nothing to choose.
  const options = isPending ? await optionsOf(tx, row) : []
  const isInWords = isPending
    ? options.length === 0
    : row.answerText !== null && !row.answerOptionId
  const about = row.about === 'responsibility' && isInWords ? 'information' : row.about
  return { about, options }
}

export async function toQuestion(tx: OrgTx, row: QuestionRow): Promise<Question> {
  const { answeredBy, answeredAt } = row
  const isAnswered = answeredBy !== null && answeredAt !== null
  return {
    id: row.id,
    taskId: row.taskId,
    agentId: row.agentId,
    ...(await askedAs(tx, row)),
    text: row.text,
    status: row.status,
    // With both times, it would say how long somebody took.
    askedAt: isAnswered ? null : row.askedAt.toISOString(),
    answer: isAnswered
      ? {
          optionId: row.answerOptionId,
          label: row.answerLabel,
          text: row.answerText,
          by: answeredBy,
          at: answeredAt.toISOString(),
        }
      : null,
  }
}
