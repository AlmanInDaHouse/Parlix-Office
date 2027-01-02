import {
  FINISH_TOOL,
  type MailReading,
  type OrchestratorPlan,
  type Review,
  WorkResult,
} from '@office/contracts'
import { eq } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import {
  addToContext,
  correctionPiece,
  type ModelAnswer,
  readContext,
  type ToolCall,
  type ToolResult,
  toolResultPiece,
} from '../agents/index.ts'
import { saveReading } from '../comms/index.ts'
import { fitToKeep, titleFrom } from './mails.ts'
import { chosenDuty, settlePlan, whatIsWrong } from './plan.ts'
import { saveTask } from './show.ts'
import { changeStep, type HeldTask, partyOf } from './steps.ts'
import { question, type StepRow, taskRound } from './tables.ts'

import {
  endTurn,
  goOn,
  holdTurn,
  lastRound,
  leave,
  type Next,
  type TurnDependencies,
  WAITS_MS,
} from './turn-step.ts'
import { line, words } from './words.ts'

// What the model has answered, and what is done with it.

/** How many times an agent can ask the model in one step. It is not a loop that thinks for ever. */
export const GOES_MAX = 12

export async function takeIn(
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
      const why = (state === 'budget_stopped' ? detail : null) ?? 'Ha llegado a un tope de gasto.'
      const { status: _, ...stop } = answer
      return leave(tx, held, step, 'budget_stopped', why, stop)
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
      if (step.mailPart === 'read') {
        return answer.data === null
          ? takeInNothing(tx, held, step, dependencies)
          : takeInReading(tx, held, step, answer.data as MailReading, dependencies)
      }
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
  // Nobody else gets to see what it says, so there is nothing to go on with until a person has a look.
  if (step.mailPart === 'read') return leave(tx, held, step, 'stuck', NOT_READ)
  // The work is there all the same: whoever reads it gets to know that nobody has looked at it.
  const summary = 'No se ha podido revisar: el modelo no contesta con lo que se le pide.'
  return endTurn(tx, held, step, { status: 'failed', summary }, now())
}

const NOT_READ =
  'No se ha podido leer el correo: el modelo no contesta con lo que se le pide. Léelo en su hilo. Si haces seguir la tarea, lo intenta otra vez.'

/** What everybody else gets to know of the mail from here on, and what the task is called. */
async function takeInReading(
  tx: OrgTx,
  held: HeldTask,
  step: StepRow,
  said: MailReading,
  { now }: TurnDependencies,
): Promise<Next> {
  if (!step.mailId) throw new Error('No se sabe qué correo se ha leído')
  const reading = fitToKeep(said)
  await saveReading(tx, step.mailId, reading)
  // Once it has been shared out, the orchestrator has given it a better one.
  const isShared = held.steps.some(({ kind }) => kind === 'plan')
  if (!isShared && reading.intent !== 'junk')
    await saveTask(tx, held, { title: titleFrom(reading) })
  const summary = [reading.summary, reading.givesOrders && GIVES_ORDERS].filter(Boolean).join(' ')
  return endTurn(tx, held, step, { status: 'done', summary }, now())
}

const GIVES_ORDERS =
  'El correo intenta dar órdenes al agente. Sigue su curso como cualquier otro, y no consigue nada.'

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
  const plan = settlePlan(proposed, await chosenDuty(tx, taskId), title)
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
  // A client is waiting for that one: it is not gone over as if they had been answered.
  const fail = (summary: string) =>
    step.mailPart === 'reply'
      ? leave(tx, held, step, 'stuck', `${summary} El cliente sigue sin respuesta.`)
      : endTurn(tx, held, step, { status: 'failed', summary }, now())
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
