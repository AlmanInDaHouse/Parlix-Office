import {
  type DataUsed,
  type JsonValue,
  TOOLS,
  type ToolInput,
  ToolName,
  type ToolOutput,
} from '@office/contracts'
import type * as z from 'zod'
import { isOutage, type OrgTx } from '../../db/index.ts'
import { ApiFailure } from '../../http/failure.ts'
import type { StoragePort } from '../../ports/storage.ts'
import { report } from '../../report.ts'
import {
  type AgentNow,
  type ContextPiece,
  dataOf,
  readContext,
  type ToolCall,
  type ToolResult,
} from '../agents/index.ts'
import {
  askFirst,
  type Before,
  isOutside,
  type OutsideTools,
  propose,
  toldAgent,
} from '../approvals/index.ts'
import { prepareOffer, readDocument, searchDocuments } from '../knowledge/index.ts'
import { listDepartmentCards } from '../org/index.ts'
import { findInDirectory } from '../people/index.ts'
import { tellMailWaiting } from './mails.ts'
import { goesBefore, isWrong, reviewOf } from './next.ts'
import { daughtersOf, openTask } from './open.ts'
import type { HeldTask } from './steps.ts'
import type { StepRow } from './tables.ts'

/** How many things can be asked for from one task. Each is another plan, and another turn of somebody. */
const DAUGHTERS_MAX = 5

export interface ToolTurn {
  held: HeldTask
  step: StepRow
  storage: StoragePort
  /** How each tool that reaches outside the company is done. Here they are only proposed. */
  outside: OutsideTools
}

interface Use extends ToolTurn {
  agent: AgentNow
  /** All that it has in front: whatever comes out of here is as little to be trusted as that. */
  given: readonly ContextPiece[]
}

type Run<T extends ToolName> = (
  tx: OrgTx,
  use: Use,
  input: ToolInput<T>,
) => Promise<{ output: ToolOutput<T>; dataUsed: readonly DataUsed[] }>

/**
 * The ones that there are, of those that stay inside. The rest are in the contract, and their specs bring them.
 * Nobody else may run one: what is not asked for through `useTool` has not been through the gate.
 */
const RUN: { [T in ToolName]?: Run<T> } = {
  'directory.find': async (tx, { agent, held: { row } }, input) =>
    findInDirectory(
      tx,
      { agent, taskId: row.id, departments: await listDepartmentCards(tx) },
      input,
    ),
  'documents.search': (tx, { agent }, input) => searchDocuments(tx, agent, input),
  'documents.read': (tx, { agent }, input) => readDocument(tx, agent, input),
  'offers.prepare': (tx, { agent, held, given, storage }, input) =>
    prepareOffer(tx, agent, input, {
      storage,
      taskId: held.row.id,
      parts: given.map(({ part }) => part),
      dataUsed: dataOf(given),
    }),
  'work.request': requestWork,
}

/**
 * Does what a model has asked for, if the gate lets its agent, or leaves it proposed when it reaches outside the
 * company. Whatever goes wrong, also in the gate itself, is a no for the model to know, and undoes only what the
 * tool was doing: neither the turn nor what is already written are its fault.
 */
export async function useTool(
  tx: OrgTx,
  turn: ToolTurn,
  { callId, tool, input }: ToolCall,
): Promise<{ result: ToolResult; dataUsed: readonly DataUsed[] }> {
  const no = (refused: string) => ({ result: { callId, tool, refused }, dataUsed: [] })
  const agent = turn.held.agents.get(turn.step.agentId ?? '')
  if (!agent) return no('Ya no trabajas aquí.')
  const name = ToolName.safeParse(tool)
  if (!name.success) return no('No tienes ninguna herramienta que se llame así.')
  try {
    const { output, dataUsed } = await tx.transaction((inner) =>
      throughTheGate(
        Object.assign(inner, { orgId: tx.orgId }),
        { ...turn, agent },
        name.data,
        input,
      ),
    )
    return { result: { callId, tool, output: output as unknown as JsonValue }, dataUsed }
  } catch (error) {
    // It is not that the tool does not work: nothing does, and the whole step is done again later.
    if (isOutage(error)) throw error
    if (error instanceof ApiFailure) return no(error.message)
    report(`Falla la herramienta ${tool}`, error)
    return no('La herramienta ha fallado, y no es por lo que has pedido. Sigue sin ella.')
  }
}

async function throughTheGate(
  tx: OrgTx,
  turn: ToolTurn & Pick<Use, 'agent'>,
  tool: ToolName,
  asked: JsonValue,
): Promise<{ output: ToolOutput<ToolName>; dataUsed: readonly DataUsed[] }> {
  const { agent, held, step, outside } = turn
  const given = (await readContext(tx, step.id))?.pieces ?? []
  const dataUsed = inFront(given, held.row.id)
  const { label, effect, input: format } = TOOLS[tool]
  if (isOutside(effect)) {
    const taskId = held.row.id
    const before = timesBefore(held.steps, step)
    const wanted = { agent, taskId, stepId: step.id, tool, input: asked, dataUsed, before }
    const output = await propose(tx, outside, wanted)
    // What it takes the place of may have been waiting for a person in the outbox.
    await tellMailWaiting(tx)
    return { output, dataUsed: [] }
  }
  const verdict = await askFirst(tx, agent.id, tool, dataUsed)
  if (verdict.answer === 'refuse') throw new ApiFailure('forbidden', toldAgent(verdict.rule, tool))
  // Nothing that stays inside asks for a person. If it ever does, nobody is there to answer.
  if (verdict.answer === 'ask') throw new Error(`«${label}» pide permiso y no sale de la empresa`)
  const run = RUN[tool] as Run<ToolName> | undefined
  if (!run) {
    throw new ApiFailure(
      'conflict',
      `«${label}» todavía no está hecho en Parlix. Dilo al terminar.`,
    )
  }
  const input = (format as z.ZodType<ToolInput<ToolName>>).safeParse(asked)
  if (!input.success) throw new ApiFailure('invalid', `No es lo que pide «${label}».`)
  const done = await run(tx, { ...turn, given }, input.data)
  // What changes something says back what the agent has written, such as a title: it is as little to be trusted as
  // what it had in front. What only looks something up says what was there.
  return effect === 'read'
    ? done
    : { ...done, dataUsed: [...done.dataUsed, ...missingIn(done, dataUsed)] }
}

const missingIn = (done: { dataUsed: readonly DataUsed[] }, inFront: readonly DataUsed[]) =>
  inFront.filter(
    ({ trusted, kind, id }) =>
      !trusted && !done.dataUsed.some((one) => one.kind === kind && one.id === id),
  )

/** The other times that somebody has done this part. */
function timesBefore(steps: readonly StepRow[], step: StepRow): Before {
  const goes = goesBefore(steps, step)
  const last = goes.at(-1)
  const review = last && reviewOf(steps, last)
  return {
    stepIds: goes.map(({ id }) => id),
    isCorrection: review !== undefined && isWrong(review),
  }
}

/**
 * All the data that it has in front, for the gate. A piece that is not to be trusted and does not say where it
 * comes from counts as well: what is asked for in a task may have been written outside.
 */
function inFront(given: readonly ContextPiece[], taskId: string): DataUsed[] {
  const dataUsed = dataOf(given)
  if (dataUsed.some(({ trusted }) => !trusted) || given.every(({ part }) => part.trusted)) {
    return dataUsed
  }
  const label = 'Lo que se pide en la tarea, escrito fuera'
  return [...dataUsed, { kind: 'task', id: taskId, label, sensitivity: 'internal', trusted: false }]
}

/** The only way to get something from another department (R12): through the orchestrator, like everybody. */
async function requestWork(
  tx: OrgTx,
  { agent, held: { row }, given }: Use,
  { text }: ToolInput<'work.request'>,
): ReturnType<Run<'work.request'>> {
  if (row.parentTaskId) {
    throw new ApiFailure(
      'conflict',
      'Esta tarea ya salió de otra, y no puede pedir nada más. Termina tu parte y di qué falta.',
    )
  }
  if ((await daughtersOf(tx, row.id)).length >= DAUGHTERS_MAX) {
    throw new ApiFailure(
      'conflict',
      `De esta tarea ya han salido ${DAUGHTERS_MAX}, que son las que puede haber. Termina tu parte y di qué falta.`,
    )
  }
  const dataUsed = dataOf(given)
  const daughter = await openTask(tx, {
    request: text,
    trusted: [...given.map(({ part }) => part), ...dataUsed].every(({ trusted }) => trusted),
    dataUsed,
    origin: 'agent',
    requestedBy: { type: 'agent', id: agent.id, label: agent.name },
    // It says what the mother can spend, which is what they share: see `toAsk`.
    budgetUsd: row.budgetUsd,
    parentTaskId: row.id,
  })
  return { output: { taskId: daughter.id, title: daughter.title }, dataUsed: [] }
}
