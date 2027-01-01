import { setTimeout as wait } from 'node:timers/promises'
import {
  FINISH_TOOL,
  type OrchestratorPlan,
  type Review,
  type StructuredTurn,
  WorkResult,
} from '@office/contracts'
import { and, asc, desc, eq, isNull } from 'drizzle-orm'
import type { Database, OrgTx } from '../../db/index.ts'
import type { EventHub } from '../../events/index.ts'
import type { Flow } from '../../flows/index.ts'
import type { ModelPort, ModelRole } from '../../ports/model.ts'
import type { StoragePort } from '../../ports/storage.ts'
import { complainer, report } from '../../report.ts'
import {
  addToContext,
  beat,
  type CallModel,
  type ContextPiece,
  compileContext,
  correctionPiece,
  hasContext,
  isHalted,
  type ModelAnswer,
  type ModelAsk,
  readContext,
  type ToolCall,
  type ToolResult,
  type TurnRef,
  toolResultPiece,
  watch,
} from '../agents/index.ts'
import { listDuties } from '../people/index.ts'
import { wakeTask } from './advance.ts'
import { A_DAY_S, TURN_FLOW } from './flows.ts'
import { piecesFor } from './pieces.ts'
import { chosenDuty, settlePlan, whatIsWrong } from './plan.ts'
import { payerOf } from './read.ts'
import { saveTask, show } from './show.ts'
import type { Slots } from './slots.ts'
import { changeStep, type HeldTask, holdTask, partyOf, passThrough, toSummary } from './steps.ts'
import { type Outcome, question, type StepRow, task, taskRound, taskStep } from './tables.ts'
import { useTool } from './tools.ts'
import { line, words } from './words.ts'

/** How many times an agent can ask the model in one step. It is not a loop that thinks for ever. */
export const GOES_MAX = 12
/** How many times in a row it is asked again when it does not answer, and how long is waited before each. */
const WAITS_MS = [0, 2000, 15_000, 60_000]

/** How long each turn should take. Past it, whoever is at it is slow: it is not cut, because it may be about to end. */
const MINUTE_MS = 60_000
const LONG_MS: Partial<Record<StepRow['kind'], number>> = {
  plan: MINUTE_MS,
  work: 5 * MINUTE_MS,
  review: MINUTE_MS,
}
const deadlineOf = ({ kind }: StepRow, at: Date) =>
  new Date(at.getTime() + (LONG_MS[kind] ?? MINUTE_MS))
/** How often whoever is thinking gives a sign of life. */
const BEAT_MS = 10_000

const ROLES: Partial<Record<StepRow['kind'], ModelRole>> = {
  plan: 'orchestrator',
  work: 'worker',
  review: 'reviewer',
}
const roleOf = ({ kind }: StepRow): ModelRole => {
  const role = ROLES[kind]
  if (!role) throw new Error(`De un paso ${kind} no se encarga ningún modelo`)
  return role
}
const outputOf = ({ kind }: StepRow): StructuredTurn | null =>
  kind === 'plan' || kind === 'review' ? kind : null

export interface TurnDependencies {
  database: Pick<Database, 'withOrg'>
  hub: Pick<EventHub, 'subscribe'>
  models: ModelPort
  storage: StoragePort
  callModel: CallModel
  slots: Slots
  now(): Date
  waitsMs?: readonly number[]
  beatMs?: number
}

/** What a turn has to do now. It comes from what is written down, never from what the flow remembers. */
type Next =
  | { do: 'ask'; stepId: string }
  | { do: 'use' }
  /** Somebody has stopped the agent. It keeps its place, and does not take up one of those of the worker. */
  | { do: 'wait' }
  /** The step is over, or it has been left for a person. */
  | { do: 'end' }

/**
 * What an agent does of a task without letting go of it: it is given what it needs, the model is asked, what it
 * asks for is used and it is asked again, until it finishes. Each answer is saved before anything is done with
 * it, so that nobody pays twice for the same one: neither after a restart nor in another flow.
 *
 * Its queue is the one of its agent, so it cannot wait there for a person, who may take days: it leaves the
 * step written down, and whoever resumes it starts another flow.
 */
export const openTurnFlow = (dependencies: TurnDependencies): Flow => ({
  ...TURN_FLOW,
  async run(flow, turnId) {
    const look = () => flow.withOrg('begin or go on', (tx) => begin(tx, turnId, dependencies))
    let next: Next = await look()
    while (next.do !== 'end') {
      if (next.do === 'wait') {
        await flow.waitForWake(A_DAY_S)
        next = await look()
      } else if (next.do === 'ask') {
        const { stepId } = next
        const answer = await flow.step<unknown>('ask the model', (signal) =>
          ask(flow.orgId, { turnId, stepId }, signal, dependencies),
        )
        next = await flow.withOrg('take in the answer', (tx) =>
          takeIn(tx, turnId, answer as ModelAnswer | null, dependencies),
        )
      } else {
        next = await flow.withOrg('use a tool', (tx) => use(tx, turnId, dependencies))
      }
    }
  },
})

// Its place in the task ---------------------------------------------------------------------------

/**
 * The step that this turn is for, with its task, or null when it is not up to this turn any more. To take it is
 * to be at it: whoever looks after it, who may have thought that there was nobody, gets to know.
 */
async function holdTurn(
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
const isLeft = ({ stopped, status, startedAt }: StepRow) =>
  stopped !== null || (status === 'waiting' && startedAt !== null)

async function begin(tx: OrgTx, turnId: string, { models, now }: TurnDependencies): Promise<Next> {
  const turn = await holdTurn(tx, turnId, now())
  if (!turn) return { do: 'end' }
  const { held, step } = turn
  const agentId = step.agentId ?? ''
  if (!held.agents.has(agentId)) {
    return endTurn(tx, held, step, { status: 'failed', summary: 'Ese agente ya no existe.' }, now())
  }
  if (await isHalted(tx, agentId)) return { do: 'wait' }
  if (!(await hasContext(tx, [step.id])).has(step.id)) {
    // It may have been moved since it was handed out to it, and what it is given is what it can read from there.
    await passThrough(tx, held.row.id, held.agents.get(agentId)?.departmentId)
    await compileContext(tx, {
      stepId: step.id,
      agentId,
      model: models.forRole(roleOf(step)).name,
      ...(await piecesFor(tx, held, step)),
    })
  }
  // Also when it comes back from having been stopped: that time was not its own.
  await changeStep(tx, held, step, {
    status: 'started',
    startedAt: step.startedAt ?? now(),
    summary: null,
    late: false,
    deadlineAt: deadlineOf(step, now()),
  })
  await show(tx, held)
  return goOn(tx, step)
}

/** What it was at: an answer that has not been attended to yet, or the next question. */
async function goOn(tx: OrgTx, step: StepRow): Promise<Next> {
  if (await isHalted(tx, step.agentId ?? '')) return { do: 'wait' }
  return (await pendingCall(tx, step.id)) ? { do: 'use' } : { do: 'ask', stepId: step.id }
}

const lastRound = async (tx: OrgTx, stepId: string) => {
  const [round] = await tx
    .select()
    .from(taskRound)
    .where(eq(taskRound.stepId, stepId))
    .orderBy(desc(taskRound.number))
    .limit(1)
  return round
}

async function pendingCall(tx: OrgTx, stepId: string) {
  const round = await lastRound(tx, stepId)
  const call = round?.calls.find(
    ({ callId }) => !round.results.some((result) => result.callId === callId),
  )
  return round && call ? { round, call } : null
}

/** The step is over, however it has gone. What it kept to go on is of no more use. */
async function endTurn(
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
async function leave(
  tx: OrgTx,
  held: HeldTask,
  step: StepRow,
  stopped: NonNullable<StepRow['stopped']>,
  summary: string,
): Promise<Next> {
  await changeStep(tx, held, step, {
    status: 'waiting',
    stopped,
    summary: toSummary(summary),
    turnId: null,
  })
  await show(tx, held)
  return { do: 'end' }
}

// Asking the model --------------------------------------------------------------------------------

type Asked = { turn: TurnRef; ask: ModelAsk; tries: number }

type Whose = { turnId: string; stepId: string }

/**
 * One call. While it waits to try again it does not take up a place, but it is still at it. It leaves it, wherever
 * it is, as soon as the step is not up to this turn any more: somebody has cancelled the task.
 */
async function ask(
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
    return await slots.use(either, () => callModel(orgId, asked.turn, asked.ask, either))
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

/** It is thinking, which is the only thing that can take long. Whoever had given it up for dead gets to know that it is not. */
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

// What it has answered ----------------------------------------------------------------------------

async function takeIn(
  tx: OrgTx,
  turnId: string,
  answer: ModelAnswer | null,
  dependencies: TurnDependencies,
): Promise<Next> {
  const turn = await holdTurn(tx, turnId, dependencies.now())
  if (!turn || !answer) return { do: 'end' }
  const { held, step } = turn
  switch (answer.status) {
    case 'halted':
      return goOn(tx, step)
    case 'over_budget': {
      const { detail, state } = held.agents.get(step.agentId ?? '') ?? {}
      const why = state === 'budget_stopped' ? detail : null
      return leave(tx, held, step, 'budget_stopped', why ?? 'Ha llegado a un tope de gasto.')
    }
    case 'timed_out':
      return tryAgain(tx, held, step, 'El modelo tarda demasiado en contestar.', dependencies)
    case 'failed': {
      const why = `El modelo no contesta. ${answer.problem}`
      return answer.retry
        ? tryAgain(tx, held, step, why, dependencies)
        : leave(tx, held, step, 'stuck', why)
    }
    case 'invalid':
      return takeInNothing(tx, held, step, dependencies)
    case 'done':
      if (step.tries > 0) await changeStep(tx, held, step, { tries: 0 })
      if (step.kind === 'work') return takeInWork(tx, held, step, answer, dependencies)
      if (answer.data === null) return takeInNothing(tx, held, step, dependencies)
      return step.kind === 'plan'
        ? takeInPlan(tx, held, step, answer.data as OrchestratorPlan, dependencies)
        : takeInReview(tx, held, step, answer.data as Review, dependencies)
  }
}
type Done = Extract<ModelAnswer, { status: 'done' }>

async function tryAgain(
  tx: OrgTx,
  held: HeldTask,
  step: StepRow,
  why: string,
  { waitsMs = WAITS_MS }: TurnDependencies,
): Promise<Next> {
  const tries = step.tries + 1
  await changeStep(tx, held, step, { tries })
  if (tries < waitsMs.length) return goOn(tx, step)
  return leave(tx, held, step, 'stuck', `${why} Se ha intentado ${tries} veces.`)
}

const NOT_VALID = 'Tu plan no valía'
const NOT_UNDERSTOOD = 'Lo que has contestado no se entiende'
const NOT_FINISHED = 'No has terminado'
const CORRECTIONS: readonly string[] = [NOT_VALID, NOT_UNDERSTOOD, NOT_FINISHED]

/** Tells it once what was wrong. Says whether it did: the second time, whoever asked decides what to do. */
async function correct(tx: OrgTx, step: StepRow, title: string, text: string): Promise<boolean> {
  const pieces = (await readContext(tx, step.id))?.pieces ?? []
  if (pieces.some(({ part }) => CORRECTIONS.includes(part.title) && part.kind === 'instructions')) {
    return false
  }
  await addToContext(tx, step.id, [correctionPiece(title, text)])
  return true
}

/** It should have answered with data and has not, or not with the ones that were asked for. */
async function takeInNothing(
  tx: OrgTx,
  held: HeldTask,
  step: StepRow,
  { now }: TurnDependencies,
): Promise<Next> {
  const told = 'Contesta solo con los datos que se te piden, con su formato y sin nada más.'
  if (await correct(tx, step, NOT_UNDERSTOOD, told)) return goOn(tx, step)
  if (step.kind === 'plan') return decide(tx, held, step, null, now())
  // The work is there all the same: whoever reads it gets to know that nobody has looked at it.
  const summary = 'No se ha podido revisar: el modelo no contesta con lo que se le pide.'
  return endTurn(tx, held, step, { status: 'failed', summary }, now())
}

async function takeInPlan(
  tx: OrgTx,
  held: HeldTask,
  step: StepRow,
  plan: OrchestratorPlan,
  { now }: TurnDependencies,
): Promise<Next> {
  const given = (await readContext(tx, step.id))?.pieces ?? []
  const wrong = whatIsWrong(plan, given)
  if (!wrong) return decide(tx, held, step, plan, now())
  if (await correct(tx, step, NOT_VALID, wrong)) return goOn(tx, step)
  return decide(tx, held, step, null, now())
}

/** Leaves the plan as it is going to be done, and asks what it asks. */
async function decide(
  tx: OrgTx,
  held: HeldTask,
  step: StepRow,
  proposed: OrchestratorPlan | null,
  at: Date,
): Promise<Next> {
  const { id: taskId, title } = held.row
  const duties = { chosen: await chosenDuty(tx, taskId), isAny: (await listDuties(tx)).length > 0 }
  const plan = settlePlan(proposed, duties, title)
  if (plan.question) {
    await tx.insert(question).values({
      ...plan.question,
      taskId,
      stepId: step.id,
      agentId: held.orchestrator.id,
    })
  }
  await saveTask(tx, held, { title: plan.title, assignee: partyOf(held.orchestrator) })
  return endTurn(tx, held, step, { status: 'done', summary: plan.summary, outcome: plan }, at)
}

async function takeInReview(
  tx: OrgTx,
  held: HeldTask,
  step: StepRow,
  { ok, problems: said }: Review,
  { now }: TurnDependencies,
): Promise<Next> {
  const problems = ok ? [] : said.map((problem) => line(problem, 300, 'No dice qué falla.'))
  const summary = ok ? 'Está bien.' : `No está bien: ${problems.join(' ')}`
  return endTurn(tx, held, step, { status: 'done', summary, outcome: { ok, problems } }, now())
}

async function takeInWork(
  tx: OrgTx,
  held: HeldTask,
  step: StepRow,
  { said, calls, refused }: Done,
  { now }: TurnDependencies,
): Promise<Next> {
  const isEnd = ({ tool }: ToolCall) => tool === FINISH_TOOL.name
  const [end] = calls.filter(isEnd)
  const fail = (summary: string) => endTurn(tx, held, step, { status: 'failed', summary }, now())
  if (end && refused.length === 0 && calls.every(isEnd)) return finish(tx, held, step, end, now())

  if (calls.length + refused.length === 0) {
    const told =
      'Has contestado sin usar ninguna herramienta, y así nadie sabe si has acabado. Si has acabado, o no puedes seguir, usa la de terminar.'
    if (await correct(tx, step, NOT_FINISHED, told)) return goOn(tx, step)
    return fail('Ha dejado de trabajar sin decir que había terminado.')
  }
  const number = ((await lastRound(tx, step.id))?.number ?? 0) + 1
  if (number >= GOES_MAX) return fail(`Ha llegado a ${GOES_MAX} pasos y no ha terminado.`)

  // It says what it has done without having seen what comes back.
  const tooSoon = calls.filter(isEnd).map(
    ({ callId, tool }): ToolResult => ({
      callId,
      tool,
      refused: 'No termines a la vez que pides otras cosas. Mira antes lo que te contestan.',
    }),
  )
  const results = [...refused, ...tooSoon]
  await tx.insert(taskRound).values({ stepId: step.id, number, said, calls, results })
  await addToContext(
    tx,
    step.id,
    results.map((result) => toolResultPiece(result, [])),
  )
  return goOn(tx, step)
}

async function finish(tx: OrgTx, held: HeldTask, step: StepRow, { input }: ToolCall, at: Date) {
  const { summary, missing } = WorkResult.parse(input)
  const rounds = await tx.select().from(taskRound).where(eq(taskRound.stepId, step.id))
  const documentIds = rounds.flatMap(({ results }) => results.flatMap(documentIn))
  const outcome = {
    summary: words(summary, 1500) || 'Ha terminado, y no dice qué ha hecho.',
    missing: missing.map((one) => line(one, 300, '')).filter(Boolean),
    documentIds,
  }
  return endTurn(tx, held, step, { status: 'done', summary: outcome.summary, outcome }, at)
}

/** What it made, by what the tool gave back: the model could say that it had made something else. */
export const documentIn = (result: ToolResult): string[] => {
  if (result.tool !== 'offers.prepare' || !('output' in result)) return []
  return [(result.output as { documentId: string }).documentId]
}

// What it asks for --------------------------------------------------------------------------------

/** One at a time, each with what it leaves behind: repeating it is not doing it twice. */
async function use(tx: OrgTx, turnId: string, { storage, now }: TurnDependencies): Promise<Next> {
  const turn = await holdTurn(tx, turnId, now())
  if (!turn) return { do: 'end' }
  const { held, step } = turn
  if (await isHalted(tx, step.agentId ?? '')) return { do: 'wait' }
  const pending = await pendingCall(tx, step.id)
  if (!pending) return goOn(tx, step)
  const { round, call } = pending
  const { result, dataUsed } = await useTool(tx, { held, step, storage }, call)
  const piece: ContextPiece = toolResultPiece(result, dataUsed)
  await addToContext(tx, step.id, [piece])
  await tx
    .update(taskRound)
    .set({ results: [...round.results, result] })
    .where(and(eq(taskRound.stepId, step.id), eq(taskRound.number, round.number)))
  return goOn(tx, step)
}
