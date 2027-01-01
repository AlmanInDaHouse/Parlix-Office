import { randomUUID } from 'node:crypto'
import type { OrchestratorPlan } from '@office/contracts'
import { and, eq, isNotNull, isNull } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { startFlow, wakeFlow } from '../../flows/index.ts'
import { isHalted } from '../agents/index.ts'
import {
  type ActionSoFar,
  actionsOf,
  ofSteps,
  ofTask,
  withdrawActions,
} from '../approvals/index.ts'
import { findReader, type Reader } from '../comms/index.ts'
import { A_DAY_S, type Flow, TASK_FLOW, TURN_FLOW } from './flows.ts'
import { mailIn } from './mails.ts'
import { goesOf, isWrong, type Move, nextMove, reviewOf } from './next.ts'
import { daughtersOf } from './open.ts'
import { pendingQuestions } from './questions.ts'
import { resultOf, whyNot } from './result.ts'
import { saveTask, show } from './show.ts'
import {
  addStep,
  changeStep,
  type HeldTask,
  holdTask,
  isStandstill,
  isVisit,
  PARLIX,
  partyOf,
  passThrough,
  toSummary,
} from './steps.ts'
import { question, type StepRow, type TaskRow, task } from './tables.ts'
import { line, quoted } from './words.ts'

export interface TaskClock {
  now(): Date
  /** How long the orchestrator is at the desk of whoever gets the work. Nobody waits for it. */
  visitMs: number
}

/**
 * Takes a task from one step to the next. All it knows is in the tables, so there is nothing to lose: it looks,
 * does what comes next and sleeps until somebody has something to tell it.
 */
export const openTaskFlow = (clock: TaskClock): Flow => ({
  ...TASK_FLOW,
  async run(flow, runId) {
    for (;;) {
      const seconds = await flow.withOrg('advance', (tx) => advance(tx, runId, clock))
      if (seconds === null) return
      await flow.waitForWake(seconds)
    }
  },
})

/** Does what comes next in a task. Says for how long there is nothing else to do, or null if it is over. */
async function advance(tx: OrgTx, runId: string, clock: TaskClock): Promise<number | null> {
  const held = await holdTask(tx, eq(task.runId, runId), (steps, row) => whoComesIn(tx, steps, row))
  if (!held) return null
  const mail = await mailIn(tx, held.row)
  const daughters = await daughtersOf(tx, held.row.id)
  const asking = await pendingQuestions(tx, eq(question.taskId, held.row.id))
  const actions = await actionsOf(tx, ofTask(held.row.id))
  const move = nextMove({
    steps: held.steps,
    isAsking: asking.length > 0,
    daughters,
    actions,
    mail,
    isHere: (agentId) => held.agents.has(agentId),
  })
  const isToldAlready = move.do === 'leave' && held.steps.some((step) => saysWhy(step, move.why))
  if (!isToldAlready) await takeUpAgain(tx, held, clock)
  await endVisits(tx, held, clock, move)
  // To hand something out is to do something: whoever stops the orchestrator stops that too.
  if (move.do !== 'wait' && !isToldAlready && !(await isHalted(tx, held.orchestrator.id))) {
    await make(tx, held, move, { actions, reader: mail.reader }, clock)
  }
  await show(tx, held)
  if (held.row.closedAt) {
    // Whoever asked for it may be waiting for this one.
    if (held.row.parentTaskId) await wakeTask(tx, held.row.parentTaskId)
    return null
  }
  const left = held.steps.filter(isVisit).map((step) => leftOf(step, clock))
  return left.length > 0 ? Math.max(0, ...left) / 1000 : A_DAY_S
}

/** Those of the last plan, and whoever reads the mail of clients: they may be about to get their first step. */
async function whoComesIn(
  tx: OrgTx,
  steps: readonly StepRow[],
  { threadId }: Pick<TaskRow, 'threadId'>,
): Promise<string[]> {
  const plan = steps.findLast(({ kind }) => kind === 'plan')
  const planned = (plan?.outcome as OrchestratorPlan | null)?.steps ?? []
  const reader = threadId === null ? null : await findReader(tx)
  return [...planned.map(({ agentId }) => agentId), ...(reader ? [reader.agentId] : [])]
}

/** Whether it is already there for a person to have a look, for the same reason. */
const saysWhy = (step: StepRow, why: string) =>
  isStandstill(step) && step.summary === toSummary(why)

/** Whoever looks after the task had thought that nobody was going to go on with it. */
async function takeUpAgain(tx: OrgTx, held: HeldTask, { now }: TaskClock) {
  for (const step of held.steps.filter(isStandstill)) {
    await changeStep(tx, held, step, { status: 'skipped', stopped: null, finishedAt: now() })
  }
}

const leftOf = ({ startedAt }: StepRow, { now, visitMs }: TaskClock) =>
  (startedAt?.getTime() ?? 0) + visitMs - now().getTime()

/** Takes the orchestrator back to its desk, when it is time or when the task goes on. */
async function endVisits(tx: OrgTx, held: HeldTask, clock: TaskClock, move: Move) {
  for (const step of held.steps.filter(isVisit)) {
    if (move.do === 'wait' && leftOf(step, clock) > 0) continue
    await changeStep(tx, held, step, { status: 'done', finishedAt: clock.now() })
  }
}

async function make(
  tx: OrgTx,
  held: HeldTask,
  move: Exclude<Move, { do: 'wait' }>,
  { actions, reader }: { actions: readonly ActionSoFar[]; reader: Reader | null },
  { now }: TaskClock,
): Promise<void> {
  const { orchestrator, steps } = held
  const byOrchestrator = { party: partyOf(orchestrator), agentId: orchestrator.id }
  const readerNow = held.agents.get(reader?.agentId ?? '')
  switch (move.do) {
    case 'read':
    case 'reply': {
      if (!readerNow) throw new Error('No hay quien lea el correo, y nadie lo había visto')
      await passThrough(tx, held.row, readerNow.departmentId)
      await startTurn(tx, held, {
        kind: 'work',
        title: move.do === 'read' ? 'Leer el correo' : 'Contestar al cliente',
        party: partyOf(readerNow),
        agentId: readerNow.id,
        mailId: move.mailId,
        mailPart: move.do,
      })
      return
    }
    case 'leave': {
      const who = readerNow ?? orchestrator
      await addStep(tx, held, {
        kind: 'assign',
        status: 'waiting',
        stopped: 'stuck',
        title: 'Seguir con el correo de un cliente',
        summary: toSummary(move.why),
        party: partyOf(who),
        agentId: who.id,
      })
      return
    }
    case 'plan': {
      const plan = await startTurn(tx, held, {
        kind: 'plan',
        title: 'Decidir quién lo hace',
        ...byOrchestrator,
      })
      // From here on it counts with what these left. One that ends later gives rise to another plan. Nobody
      // has a closed one in their hands, so it does not matter that this comes after the agents.
      await tx
        .update(task)
        .set({ takenInStepId: plan.id })
        .where(
          and(
            eq(task.parentTaskId, held.row.id),
            isNull(task.takenInStepId),
            isNotNull(task.closedAt),
          ),
        )
      return
    }
    case 'work': {
      const { plan, position, again } = move
      const part = (plan.outcome as OrchestratorPlan).steps[position]
      const agent = held.agents.get(part?.agentId ?? '')
      if (!part || !agent) throw new Error('El plan no dice quién lo hace')
      const place = { planStepId: plan.id, planPosition: position }
      if (!again) {
        await addStep(tx, held, {
          kind: 'assign',
          status: 'started',
          title: line(`Se lo lleva a ${agent.name}`, 300),
          ...byOrchestrator,
          ...place,
          outcome: { agentId: agent.id },
          startedAt: now(),
        })
      }
      const review = again && reviewOf(steps, again)
      if (review && isWrong(review)) await takeBack(tx, goesOf(steps, plan.id, position))
      await passThrough(tx, held.row, agent.departmentId)
      await startTurn(tx, held, {
        kind: 'work',
        title: part.title,
        instruction: part.instruction,
        party: partyOf(agent),
        agentId: agent.id,
        ...place,
      })
      return
    }
    case 'review':
      await startTurn(tx, held, {
        kind: 'review',
        title: line(`Revisar ${quoted(move.of.title)}`, 300),
        ...byOrchestrator,
        reviewsStepId: move.of.id,
        reviewsAgentId: move.of.agentId,
      })
      return
    case 'close': {
      const { status } = move
      const result = status === 'done' ? await resultOf(tx, steps, actions) : whyNot(steps, actions)
      await addStep(tx, held, {
        kind: 'close',
        status,
        title: 'Cerrar la tarea',
        summary: toSummary(result),
        startedAt: now(),
        finishedAt: now(),
      })
      await saveTask(tx, held, { status, result, assignee: null, isClosed: true })
      return
    }
  }
}

/**
 * What these had asked for outside the company and has not left. Whoever does it again will ask for something else,
 * and until then nobody should approve what somebody has found something wrong with.
 */
const takeBack = (tx: OrgTx, goes: readonly StepRow[]) =>
  withdrawActions(tx, ofSteps(goes.map(({ id }) => id)), {
    by: PARLIX,
    why: 'Al revisar el trabajo ha salido que algo falla, y se vuelve a hacer.',
    isLeaving: 'leave',
  })

/** A step for an agent, and the flow that does it when its turn comes. */
async function startTurn(
  tx: OrgTx,
  held: HeldTask,
  step: Omit<Parameters<typeof addStep>[2], 'status' | 'turnId'> & { agentId: string },
): Promise<StepRow> {
  const id = randomUUID()
  const row = await addStep(tx, held, { ...step, id, status: 'waiting', turnId: id })
  await startFlow(tx, TURN_FLOW, id, { queue: step.agentId })
  return row
}

/** Makes a task look again at how it is. */
export async function wakeTask(tx: OrgTx, taskId: string) {
  const [row] = await tx.select({ runId: task.runId }).from(task).where(eq(task.id, taskId))
  if (row) await wakeFlow(tx, TASK_FLOW, row.runId)
}
