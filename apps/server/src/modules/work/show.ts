import type { AgentPlace } from '@office/contracts'
import type { TaskStatus } from '@office/contracts/api'
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { type AgentStateChange, setAgentState } from '../agents/index.ts'
import { type ActionSoFar, actionsOf, ofTask, pendingOf } from '../approvals/index.ts'
import { mailIn, tellMailWaiting } from './mails.ts'
import { nextMove, type TaskSoFar } from './next.ts'
import { daughtersOf } from './open.ts'
import { pendingQuestions } from './questions.ts'
import { type HeldTask, PARLIX, partyOf, TURNS } from './steps.ts'
import { question, type StepRow, type TaskRow, task, taskStep } from './tables.ts'
import { cut } from './words.ts'

/**
 * Leaves the task, and everybody who has something to do with it, saying what its steps say. Whoever changes
 * a step calls it at the end. It is worked out from what there is and not from what has just happened, so
 * that nobody has to remember how things were, nor do two tasks at once leave an agent as neither says.
 */
export async function show(tx: OrgTx, held: HeldTask) {
  if (held.hasMoved && !held.row.closedAt) await showTask(tx, held)
  await showAgents(tx, [...held.agents.keys()])
  await tellMailWaiting(tx)
}

async function showTask(tx: OrgTx, held: HeldTask) {
  const asking = await pendingQuestions(tx, eq(question.taskId, held.row.id))
  const actions = await actionsOf(tx, ofTask(held.row.id))
  const proposed = actions.find(({ state }) => state === 'pending')
  const doing = held.steps.find(({ kind, finishedAt }) => TURNS.includes(kind) && !finishedAt)
  const isAsking = asking.length > 0
  // While there is something else to go on with, that is how it goes: it is not waiting for anybody yet.
  const isApproving =
    proposed !== undefined && !doing && (await isStill(tx, held, { isAsking, actions }))
  const status = statusOf(held.steps, { isAsking, isApproving })
  const waiting = isApproving && partyOf({ id: proposed.agentId, name: proposed.agentName })
  await saveTask(tx, held, {
    status,
    // Whatever nobody is doing is in the hands of the orchestrator.
    assignee:
      status === 'queued' ? null : (doing?.party ?? (waiting || partyOf(held.orchestrator))),
  })
}

/** Whether nobody has anything to do in it until somebody decides. */
async function isStill(
  tx: OrgTx,
  { row, steps }: HeldTask,
  soFar: Pick<TaskSoFar, 'isAsking' | 'actions'>,
) {
  const daughters = await daughtersOf(tx, row.id)
  const mail = await mailIn(tx, row)
  return nextMove({ ...soFar, steps, daughters, mail, isHere: () => true }).do === 'wait'
}

function statusOf(
  steps: readonly StepRow[],
  { isAsking, isApproving }: { isAsking: boolean; isApproving: boolean },
): TaskStatus {
  const isStopped = (how: StepRow['stopped']) => steps.some(({ stopped }) => stopped === how)
  if (isStopped('stuck')) return 'stuck'
  if (isStopped('budget_stopped')) return 'budget_stopped'
  if (isApproving) return 'waiting_approval'
  if (isAsking) return 'waiting_person'
  return steps.some(({ startedAt }) => startedAt) ? 'working' : 'queued'
}

export async function saveTask(
  tx: OrgTx,
  held: HeldTask,
  {
    isClosed = false,
    ...fields
  }: Partial<Pick<TaskRow, 'title' | 'status' | 'assignee' | 'result' | 'runId'>> & {
    isClosed?: boolean
  },
) {
  const now = sql`clock_timestamp()`
  const [row] = await tx
    .update(task)
    .set({ ...fields, updatedAt: now, ...(isClosed && { closedAt: now }) })
    .where(eq(task.id, held.row.id))
    .returning()
  if (row) held.row = row
}

/**
 * The state of these agents, whom whoever calls has locked, with all that they have in every task. What
 * they are doing goes first, then what somebody has to look at, then what they wait for. One that has done its
 * part stays as finished until the task closes.
 */
export async function showAgents(tx: OrgTx, agentIds: readonly string[]) {
  const steps = await tx
    .select({
      agentId: taskStep.agentId,
      taskId: taskStep.taskId,
      kind: taskStep.kind,
      status: taskStep.status,
      title: taskStep.title,
      summary: taskStep.summary,
      stopped: taskStep.stopped,
      outcome: taskStep.outcome,
      deadlineAt: taskStep.deadlineAt,
      late: taskStep.late,
    })
    .from(taskStep)
    .innerJoin(task, eq(task.id, taskStep.taskId))
    .where(
      and(
        inArray(taskStep.agentId, [...agentIds]),
        isNull(task.closedAt),
        or(
          isNull(taskStep.finishedAt),
          and(eq(taskStep.kind, 'work'), eq(taskStep.status, 'done')),
        ),
      ),
    )
    .orderBy(asc(taskStep.createdAt), asc(taskStep.index))
  const asked = await pendingQuestions(tx, inArray(question.agentId, [...agentIds]))
  const proposed = await actionsOf(tx, pendingOf(agentIds))

  for (const agentId of [...agentIds].toSorted()) {
    const own = steps.filter((step) => step.agentId === agentId)
    const waits = {
      asking: asked.find((one) => one.agentId === agentId),
      proposing: proposed.find((one) => one.agentId === agentId),
    }
    await setAgentState(tx, { agentId, actor: PARLIX, ...stateFrom(own, waits) })
  }
}

type Shown = Pick<
  StepRow,
  'taskId' | 'kind' | 'status' | 'title' | 'summary' | 'stopped' | 'outcome' | 'deadlineAt' | 'late'
>
const DESK: AgentPlace = { kind: 'desk' }
const DETAIL_MAX = 300

function stateFrom(
  steps: readonly Shown[],
  {
    asking,
    proposing,
  }: { asking: { taskId: string; text: string } | undefined; proposing: ActionSoFar | undefined },
): Omit<AgentStateChange, 'agentId' | 'actor'> & { place: AgentPlace } {
  const begun = steps.filter(({ status }) => status === 'started')
  const turn = begun.find(({ kind }) => kind !== 'assign')
  if (turn) {
    const { taskId, title, deadlineAt, late } = turn
    // Nobody else is slow: of whoever waits for a person, it would tell how long that person takes.
    return { state: 'working', place: DESK, taskId, detail: title, deadlineAt, slow: late }
  }
  const visit = begun.at(-1)
  if (visit?.outcome && 'agentId' in visit.outcome) {
    const place: AgentPlace = { kind: 'visiting', type: 'agent', id: visit.outcome.agentId }
    return { state: 'working', place, taskId: visit.taskId, detail: visit.title }
  }
  for (const how of ['stuck', 'budget_stopped'] as const) {
    const left = steps.find(({ stopped }) => stopped === how)
    if (!left) continue
    const detail = cut(left.summary ?? left.title, DETAIL_MAX)
    return { state: how, place: DESK, taskId: left.taskId, detail }
  }
  if (proposing) {
    const { taskId, label } = proposing
    return { state: 'waiting_approval', place: DESK, taskId, detail: label }
  }
  if (asking) {
    const detail = cut(asking.text, DETAIL_MAX)
    return { state: 'waiting_person', place: DESK, taskId: asking.taskId, detail }
  }
  const done = steps.findLast(({ status }) => status === 'done')
  if (done) return { state: 'done', place: DESK, taskId: done.taskId, detail: done.title }
  return { state: 'idle', place: DESK }
}
