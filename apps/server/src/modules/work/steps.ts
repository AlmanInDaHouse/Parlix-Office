import { randomUUID } from 'node:crypto'
import type { EventActor } from '@office/contracts'
import type { TaskParty } from '@office/contracts/api'
import { and, asc, eq, inArray, isNull, type SQL } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { recordEvent } from '../../events/index.ts'
import { type AgentNow, costOfSteps, findOrchestrator, lockAgents } from '../agents/index.ts'
import { takeThreadThrough } from '../comms/index.ts'
import { type StepRow, type TaskRow, task, taskDepartment, taskStep } from './tables.ts'
import { cut } from './words.ts'

export const PARLIX: EventActor = { type: 'system', id: null, label: 'Parlix Office' }

/** The kinds of step that are a turn of an agent, with its model. The rest is done by code. */
export const TURNS: readonly StepRow['kind'][] = ['plan', 'work', 'review']

/** The orchestrator is still at the desk of whoever it has taken it to. */
export const isVisit = ({ kind, status }: Pick<StepRow, 'kind' | 'status'>) =>
  kind === 'assign' && status === 'started'

/** What is left in a task that nobody goes on with, between one step and the next. See `watcher.ts`. */
export const isStandstill = ({ kind, stopped }: Pick<StepRow, 'kind' | 'stopped'>) =>
  kind === 'assign' && stopped !== null

/** From here on, whoever reads the work of that department reads this task too, and the mail that it is about. */
export async function passThrough(
  tx: OrgTx,
  { id: taskId, threadId }: Pick<TaskRow, 'id' | 'threadId'>,
  departmentId: string | null | undefined,
): Promise<void> {
  if (!departmentId) return
  await tx.insert(taskDepartment).values({ taskId, departmentId }).onConflictDoNothing()
  if (threadId) await takeThreadThrough(tx, threadId, departmentId)
}

/** A task that nobody else can touch until the transaction ends, with whoever has something to do with it. */
export interface HeldTask {
  row: TaskRow
  /** In order. Whoever adds or changes one leaves it here too. */
  steps: StepRow[]
  /** The ones that exist. */
  agents: ReadonlyMap<string, AgentNow>
  orchestrator: AgentNow
  /** Whether any of its steps goes in another way than before. */
  hasMoved: boolean
  /** The person who is changing it, when it is one. */
  by?: EventActor
}

/**
 * Takes an open task, or gives null when there is no such one, or it is closed. Everything that changes a
 * task goes through here before anything else, because locks are always taken in this order: tasks, a mother
 * before its daughters, then agents, then events. In any other one, two flows could wait for each other, and
 * the one that loses is left broken.
 *
 * `with` are the agents that are going to come into it, besides those that are already there.
 */
export async function holdTask(
  tx: OrgTx,
  which: SQL | undefined,
  alsoWith: (
    steps: readonly StepRow[],
    row: TaskRow,
  ) => readonly string[] | Promise<readonly string[]> = () => [],
): Promise<HeldTask | null> {
  const [row] = await tx
    .select()
    .from(task)
    .where(and(which, isNull(task.closedAt)))
    .for('update')
  if (!row) return null
  const steps = await stepsOf(tx, row.id)
  const orchestratorId = await findOrchestrator(tx)
  const involved = steps.flatMap(({ agentId }) => agentId ?? [])
  const others = await alsoWith(steps, row)
  const agents = await lockAgents(tx, [orchestratorId, ...involved, ...others])
  const orchestrator = agents.get(orchestratorId)
  if (!orchestrator) throw new Error('La empresa no tiene orquestador')
  return { row, steps, agents, orchestrator, hasMoved: false }
}

/** Takes the open ones of these, always in the same order. A mother has to be taken before its daughters. */
export async function lockTasks(
  tx: OrgTx,
  which: SQL | undefined,
  { closedToo = false }: { closedToo?: boolean } = {},
): Promise<string[]> {
  const rows = await tx
    .select({ id: task.id })
    .from(task)
    .where(and(which, closedToo ? undefined : isNull(task.closedAt)))
    .orderBy(asc(task.id))
    .for('update')
  return rows.map(({ id }) => id)
}

/**
 * Several that are already taken, those that are open, each with everybody who has something to do with any of them:
 * once the first one has changed, it would be too late to wait for the agents of another.
 */
export async function holdTasks(tx: OrgTx, taskIds: readonly string[]): Promise<HeldTask[]> {
  const rows = await tx
    .selectDistinct({ agentId: taskStep.agentId })
    .from(taskStep)
    .where(inArray(taskStep.taskId, [...taskIds]))
  const agentIds = rows.flatMap(({ agentId }) => agentId ?? [])
  const all: HeldTask[] = []
  for (const id of taskIds) {
    const held = await holdTask(tx, eq(task.id, id), () => agentIds)
    if (held) all.push(held)
  }
  return all
}

export const stepsOf = (tx: OrgTx, taskId: string): Promise<StepRow[]> =>
  tx.select().from(taskStep).where(eq(taskStep.taskId, taskId)).orderBy(asc(taskStep.index))

export const partyOf = ({ id, name }: Pick<AgentNow, 'id' | 'name'>): TaskParty => ({
  type: 'agent',
  id,
  label: name,
})

type NewStep = Pick<StepRow, 'kind' | 'status' | 'title'> &
  Partial<Omit<typeof taskStep.$inferInsert, 'taskId' | 'index' | 'orgId'>>

export async function addStep(tx: OrgTx, held: HeldTask, fields: NewStep): Promise<StepRow> {
  const { id = randomUUID() } = fields
  const [row] = await tx
    .insert(taskStep)
    .values({ ...fields, id, taskId: held.row.id, index: held.steps.length })
    .returning()
  if (!row) throw new Error('El paso no se ha guardado')
  held.steps.push(row)
  held.hasMoved = true
  await tell(tx, held, row)
  return row
}

/** Changes a step. When what changes is how it goes, or whether it goes on, everybody gets to know. */
export async function changeStep(
  tx: OrgTx,
  held: HeldTask,
  { id }: Pick<StepRow, 'id'>,
  fields: Partial<
    Pick<
      StepRow,
      | 'status'
      | 'summary'
      | 'turnId'
      | 'stopped'
      | 'budgetStop'
      | 'tries'
      | 'outcome'
      | 'deadlineAt'
      | 'late'
      | 'startedAt'
      | 'finishedAt'
    >
  >,
): Promise<StepRow> {
  const at = held.steps.findIndex((step) => step.id === id)
  const before = held.steps[at]
  // Whoever says how it stops, or that it goes on, leaves nothing behind of why it had stopped before.
  const change = 'stopped' in fields ? { budgetStop: null, ...fields } : fields
  const [row] = await tx.update(taskStep).set(change).where(eq(taskStep.id, id)).returning()
  if (!row || !before) throw new Error('Ese paso no es de esta tarea')
  held.steps[at] = row
  if (row.status !== before.status || row.stopped !== before.stopped) {
    held.hasMoved = true
    await tell(tx, held, row)
  }
  return row
}

const SUMMARY_MAX = 1000
/** As it fits in its column and in its event. */
export const toSummary = (text: string) => cut(text, SUMMARY_MAX)

async function tell(tx: OrgTx, { row: { id: taskId }, by }: HeldTask, step: StepRow) {
  const { party } = step
  // Taking it to somebody is about whoever gets it, and the rest about whoever does it.
  const target = step.outcome && 'agentId' in step.outcome ? step.outcome.agentId : step.agentId
  await recordEvent(tx, {
    type: 'task.step',
    actor: by ?? (party?.type === 'agent' ? { ...party, type: 'agent' } : PARLIX),
    target: target ? { type: 'agent', id: target } : null,
    taskId,
    data: {
      stepId: step.id,
      index: step.index,
      kind: step.kind,
      status: step.status,
      title: step.title,
      summary: step.summary,
      costUsd: (await costOfSteps(tx, [step.id])).get(step.id) ?? 0,
    },
  })
}
