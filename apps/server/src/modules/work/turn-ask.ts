import { setTimeout as wait } from 'node:timers/promises'
import type { StructuredTurn } from '@office/contracts'
import { and, asc, eq, isNull } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { complainer, report } from '../../report.ts'
import {
  beat,
  type ModelAnswer,
  type ModelAsk,
  readContext,
  type TurnRef,
  watch,
} from '../agents/index.ts'
import { payerOf } from './read.ts'
import { type StepRow, task, taskRound, taskStep } from './tables.ts'
import { holdTurn, isLeft, roleOf, type TurnDependencies, WAITS_MS } from './turn-step.ts'

// Asking the model what comes next in a turn.

/** How often whoever is thinking gives a sign of life. */
const BEAT_MS = 10_000

const outputOf = ({ kind, mailPart }: StepRow): StructuredTurn | null => {
  if (mailPart === 'read') return 'mail_reading'
  return kind === 'plan' || kind === 'review' ? kind : null
}

type Asked = { turn: TurnRef; ask: ModelAsk; tries: number }

type Whose = { turnId: string; stepId: string }

/**
 * One call. While it waits to try again it does not take up a place, but it is still at it. It leaves it, wherever
 * it is, as soon as the step is not up to this turn any more: somebody has cancelled the task.
 */
export async function ask(
  orgId: string,
  whose: Whose,
  signal: AbortSignal,
  { database, hub, callModel, slots, now, waitsMs = WAITS_MS, beatMs = BEAT_MS }: TurnDependencies,
): Promise<ModelAnswer | null> {
  const isOff = async (tx: OrgTx) => (await stepOf(tx, whose)) === null
  const watching = watch({ database, hub }, orgId, isOff)
  const either = AbortSignal.any([signal, watching.signal])
  const isAlive = () => database.withOrg(orgId, (tx) => giveSign(tx, whose, now()))
  const stopBeating = every(beatMs, 'No se puede decir que un agente sigue con lo suyo', isAlive)
  try {
    const asked = await database.withOrg(orgId, (tx) => toAsk(tx, whose), { readOnly: true })
    if (!asked) return null
    const ms = waitsMs[Math.min(asked.tries, waitsMs.length - 1)] ?? 0
    if (ms > 0) await wait(ms, undefined, { signal: either })
    return await slots.use(() => callModel(orgId, asked.turn, asked.ask, either), either)
  } catch (error) {
    if (signal.aborted || !watching.signal.aborted) throw error
    const problem = watching.problem()
    if (problem === null) return null
    const what = 'No se ha podido saber si alguien ha cancelado la tarea'
    report(what, problem)
    return { status: 'failed', problem: `${what}.`, retry: true }
  } finally {
    watching.close()
    await stopBeating()
  }
}

/**
 * It is thinking, which is the only thing that can take long. Whoever had given it up for dead gets to know that
 * it is not.
 */
async function giveSign(tx: OrgTx, whose: Whose, at: Date) {
  const step = await stepOf(tx, whose)
  if (step && isLeft(step)) await holdTurn(tx, whose.turnId, at)
  if (step?.agentId) await beat(tx, step.agentId, at)
}

/** Now and every so often, never two at once. To stop it is to wait for the one that is half way. */
function every(ms: number, whatFails: string, work: () => Promise<void>): () => Promise<void> {
  const complain = complainer(whatFails)
  let doing: Promise<void> | null = null
  const start = () => {
    doing ??= work()
      .catch(complain)
      .finally(() => {
        doing = null
      })
  }
  start()
  const timer = setInterval(start, ms)
  return async () => {
    clearInterval(timer)
    await doing
  }
}

/** The step, while it is still up to that turn. */
async function stepOf(tx: OrgTx, { turnId, stepId }: Whose): Promise<StepRow | null> {
  const isIts = and(
    eq(taskStep.id, stepId),
    eq(taskStep.turnId, turnId),
    isNull(taskStep.finishedAt),
  )
  const [step] = await tx.select().from(taskStep).where(isIts)
  return step ?? null
}

async function toAsk(tx: OrgTx, whose: Whose): Promise<Asked | null> {
  const { stepId } = whose
  const step = await stepOf(tx, whose)
  const context = step && (await readContext(tx, stepId))
  if (!step || !context) return null
  const [row] = await tx.select().from(task).where(eq(task.id, step.taskId))
  if (!row) return null
  const payer = await payerOf(tx, row)
  const { budgetUsd, extraUsd } = payer
  const all = await tx
    .select({ said: taskRound.said, results: taskRound.results })
    .from(taskRound)
    .where(eq(taskRound.stepId, stepId))
    .orderBy(asc(taskRound.number))
  // One that has been forgotten cannot be told as it went: see `forgetPerson`.
  const rounds = all.filter(({ said }) => said.length > 0)
  const parts = context.pieces.map(({ part }) => part)
  const brought = parts.filter(({ kind }) => kind === 'tool_result')
  // The last ones go behind, each as an answer to what it asked for, and not here too.
  const behind = new Set(
    brought.slice(brought.length - rounds.flatMap(({ results }) => results).length),
  )
  return {
    tries: step.tries,
    turn: {
      agentId: context.agentId,
      stepId,
      task: { id: row.id, budgetTaskId: payer.id, budgetUsd, extraUsd },
    },
    ask: {
      role: roleOf(step),
      output: outputOf(step),
      tools: context.tools,
      parts: parts.filter((part) => !behind.has(part)),
      rounds,
    },
  }
}
