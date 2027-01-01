import {
  type DataUsed,
  type JsonValue,
  TOOLS,
  type ToolInput,
  type ToolName,
  type ToolOutput,
} from '@office/contracts'
import { isOutage, type OrgTx } from '../../db/index.ts'
import { ApiFailure } from '../../http/failure.ts'
import type { StoragePort } from '../../ports/storage.ts'
import { report } from '../../report.ts'
import {
  type AgentNow,
  type ContextPiece,
  dataOf,
  mayUse,
  readContext,
  type ToolCall,
  type ToolResult,
} from '../agents/index.ts'
import { prepareOffer, readDocument, searchDocuments } from '../knowledge/index.ts'
import { listDepartmentCards } from '../org/index.ts'
import { findInDirectory } from '../people/index.ts'
import { daughtersOf, openTask } from './open.ts'
import type { HeldTask } from './steps.ts'
import type { StepRow } from './tables.ts'

/** How many things can be asked for from one task. Each is another plan, and another turn of somebody. */
const DAUGHTERS_MAX = 5

export interface ToolTurn {
  held: HeldTask
  step: StepRow
  storage: StoragePort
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

/** The ones that there are. The rest are in the contract, and their specs bring them. */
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
 * Does what a model has asked for, if its agent may. Whatever goes wrong is for the model to know, and undoes
 * only what the tool was doing: neither the turn nor what is already written are its fault.
 */
export async function useTool(
  tx: OrgTx,
  turn: ToolTurn,
  { callId, tool, input }: ToolCall,
): Promise<{ result: ToolResult; dataUsed: readonly DataUsed[] }> {
  const no = (refused: string) => ({ result: { callId, tool, refused }, dataUsed: [] })
  const agent = turn.held.agents.get(turn.step.agentId ?? '')
  if (!agent) return no('Ya no trabajas aquí.')
  const answer = await mayUse(tx, agent.id, tool)
  if (!answer.allowed) return no(answer.why)
  const name = tool as ToolName
  const run = RUN[name] as Run<ToolName> | undefined
  if (!run) return no(`«${TOOLS[name].label}» todavía no está hecho en Parlix. Dilo al terminar.`)
  const given = (await readContext(tx, turn.step.id))?.pieces ?? []
  try {
    const { output, dataUsed } = await tx.transaction((inner) =>
      run(
        Object.assign(inner, { orgId: tx.orgId }),
        { ...turn, agent, given },
        input as ToolInput<ToolName>,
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
