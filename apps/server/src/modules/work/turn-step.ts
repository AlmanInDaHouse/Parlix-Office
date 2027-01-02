import { desc, eq } from 'drizzle-orm'
import type { Database, OrgTx } from '../../db/index.ts'
import type { EventHub } from '../../events/index.ts'
import type { ModelPort, ModelRole } from '../../ports/model.ts'
import type { StoragePort } from '../../ports/storage.ts'
import type { Slots } from '../../slots.ts'
import { type CallModel, isHalted } from '../agents/index.ts'
import type { OutsideTools } from '../approvals/index.ts'
import { wakeTask } from './advance.ts'
import { show } from './show.ts'
import { changeStep, type HeldTask, holdTask, toSummary } from './steps.ts'
import { type Outcome, type StepRow, task, taskRound, taskStep } from './tables.ts'

// The step that a turn is for: whose it is, what comes next in it and how it ends. Everything that the turn does
// goes through here. See `turn.ts`.

export interface TurnDependencies {
  database: Pick<Database, 'withOrg'>
  hub: Pick<EventHub, 'subscribe'>
  models: ModelPort
  storage: StoragePort
  outside: OutsideTools
  callModel: CallModel
  slots: Slots
  now(): Date
  waitsMs?: readonly number[]
  beatMs?: number
}

/** What a turn has to do now. It comes from what is written down, never from what the flow remembers. */
export type Next =
  | { do: 'ask'; stepId: string }
  | { do: 'use' }
  /** Somebody has stopped the agent. It keeps its place, and does not take up one of those of the worker. */
  | { do: 'wait' }
  /** The step is over, or it has been left for a person. */
  | { do: 'end' }

/** How many times in a row it is asked again when it does not answer, and how long is waited before each. */
export const WAITS_MS = [0, 2000, 15_000, 60_000]

/** How long each turn should take. Past it, whoever is at it is slow: it is not cut, because it may be about to end. */
const MINUTE_MS = 60_000

const LONG_MS: Partial<Record<StepRow['kind'], number>> = {
  plan: MINUTE_MS,
  work: 5 * MINUTE_MS,
  review: MINUTE_MS,
}

export const deadlineOf = ({ kind, mailPart }: StepRow, at: Date) =>
  new Date(at.getTime() + ((mailPart === 'read' ? null : LONG_MS[kind]) ?? MINUTE_MS))

const ROLES: Partial<Record<StepRow['kind'], ModelRole>> = {
  plan: 'orchestrator',
  work: 'worker',
  review: 'reviewer',
}

export const roleOf = ({ kind }: StepRow): ModelRole => {
  const role = ROLES[kind]
  if (!role) throw new Error(`De un paso ${kind} no se encarga ningún modelo`)
  return role
}

/**
 * The step that this turn is for, with its task, or null when it is not up to this turn any more. To take it is
 * to be at it: whoever looks after it, who may have thought that there was nobody, gets to know.
 */
export async function holdTurn(
  tx: OrgTx,
  turnId: string,
  at: Date,
): Promise<{ held: HeldTask; step: StepRow } | null> {
  const [found] = await tx
    .select({ taskId: taskStep.taskId })
    .from(taskStep)
    .where(eq(taskStep.turnId, turnId))
  const held = found && (await holdTask(tx, eq(task.id, found.taskId)))
  // Looked for again: until the task is ours, somebody could be taking it away.
  let step = held?.steps.find((one) => one.turnId === turnId && !one.finishedAt)
  if (!held || !step) return null
  if (isLeft(step)) {
    step = await changeStep(tx, held, step, {
      status: step.startedAt ? 'started' : 'waiting',
      stopped: null,
      summary: null,
      late: false,
      deadlineAt: deadlineOf(step, at),
    })
    await show(tx, held)
  }
  return { held, step }
}

/** Nobody was at it, by what everybody sees: it was given up for dead, and maybe somebody has made it go on. */
export const isLeft = ({ stopped, status, startedAt }: StepRow) =>
  stopped !== null || (status === 'waiting' && startedAt !== null)

/** What it was at: an answer that has not been attended to yet, or the next question. */
export async function goOn(tx: OrgTx, step: StepRow): Promise<Next> {
  if (await isHalted(tx, step.agentId ?? '')) return { do: 'wait' }
  return (await pendingCall(tx, step.id)) ? { do: 'use' } : { do: 'ask', stepId: step.id }
}

export const lastRound = async (tx: OrgTx, stepId: string) => {
  const [round] = await tx
    .select()
    .from(taskRound)
    .where(eq(taskRound.stepId, stepId))
    .orderBy(desc(taskRound.number))
    .limit(1)
  return round
}

export async function pendingCall(tx: OrgTx, stepId: string) {
  const round = await lastRound(tx, stepId)
  const call = round?.calls.find(
    ({ callId }) => !round.results.some((result) => result.callId === callId),
  )
  return round && call ? { round, call } : null
}

/** The step is over, however it has gone. What it kept to go on is of no more use. */
export async function endTurn(
  tx: OrgTx,
  held: HeldTask,
  step: StepRow,
  {
    status,
    summary,
    outcome = null,
  }: {
    status: 'done' | 'failed'
    summary: string
    outcome?: Outcome | null
  },
  finishedAt: Date,
): Promise<Next> {
  await changeStep(tx, held, step, {
    status,
    summary: toSummary(summary),
    outcome,
    tries: 0,
    startedAt: step.startedAt ?? finishedAt,
    finishedAt,
  })
  await tx.delete(taskRound).where(eq(taskRound.stepId, step.id))
  await show(tx, held)
  await wakeTask(tx, held.row.id)
  return { do: 'end' }
}

/** Nobody goes on with it until a person has a look. Whatever it had done stays, and so does its reason. */
export async function leave(
  tx: OrgTx,
  held: HeldTask,
  step: StepRow,
  stopped: NonNullable<StepRow['stopped']>,
  summary: string,
  budgetStop: StepRow['budgetStop'] = null,
): Promise<Next> {
  await changeStep(tx, held, step, {
    status: 'waiting',
    stopped,
    budgetStop,
    summary: toSummary(summary),
    turnId: null,
  })
  await show(tx, held)
  return { do: 'end' }
}
