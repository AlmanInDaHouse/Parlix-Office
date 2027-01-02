import { TOOLS, type ToolName } from '@office/contracts'
import { and, asc, eq, inArray, isNotNull, isNull, ne, type SQL } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { type ActionRow, action } from './tables.ts'

/** Somebody has to decide about it, or it has to be carried out. */
export const isOpen = and(
  isNull(action.outcome),
  inArray(action.status, ['allowed', 'pending', 'approved']),
)

/** How what a step asked for is going, for whoever takes the task on. */
export interface ActionSoFar {
  id: string
  taskId: string
  stepId: string
  agentId: string
  agentName: string
  /** «Responder a un cliente». */
  label: string
  /**
   * `pending` waits for a person, and `let` for code to carry it out. `rejected` is that somebody has turned it
   * down, and `undone` that it is not going to be done, for whatever else.
   */
  state: 'pending' | 'let' | 'done' | 'rejected' | 'undone'
  /** For people, when it has not been done: why. Without the words of whoever turned it down. */
  why: string | null
}

/** In order. One whose place another one has taken is not there, nor is one that nobody wants any more. */
export async function actionsOf(tx: OrgTx, which: SQL | undefined): Promise<ActionSoFar[]> {
  const counts = and(ne(action.status, 'superseded'), ne(action.status, 'withdrawn'))
  const rows = await tx
    .select()
    .from(action)
    .where(and(which, counts))
    .orderBy(asc(action.requestedAt), asc(action.id))
  return rows.map((row) => ({
    id: row.id,
    taskId: row.taskId,
    stepId: row.stepId,
    agentId: row.agentId,
    agentName: row.agentName,
    label: labelOf(row),
    ...stateOf(row),
  }))
}

export const ofTask = (taskId: string) => eq(action.taskId, taskId)
export const ofTasks = (taskIds: readonly string[]) => inArray(action.taskId, [...taskIds])
/** Every answer to a client that a task has asked for. It can only be in the thread that it is about: see `mail.reply`. */
export const answersOf = (taskId: string) =>
  and(ofTask(taskId), eq(action.tool, 'mail.reply' satisfies ToolName))
export const ofSteps = (stepIds: readonly string[]) => inArray(action.stepId, [...stepIds])
/** What these agents are waiting for a person to decide. */
export const pendingOf = (agentIds: readonly string[]) =>
  and(inArray(action.agentId, [...agentIds]), eq(action.status, 'pending'))
/** What these agents have asked for and is not over. */
export const openOf = (agentIds: readonly string[]) =>
  and(inArray(action.agentId, [...agentIds]), isOpen)

/** The ones of a task that somebody has had to look at, or still has to. */
export async function approvalIdsOf(tx: OrgTx, taskId: string): Promise<string[]> {
  const rows = await tx
    .select({ id: action.id })
    .from(action)
    .where(and(ofTask(taskId), isNotNull(action.rule)))
    .orderBy(asc(action.requestedAt), asc(action.id))
  return rows.map(({ id }) => id)
}

export const labelOf = ({ tool }: Pick<ActionRow, 'tool'>) => TOOLS[tool as ToolName]?.label ?? tool

function stateOf({ status, outcome, detail }: ActionRow): Pick<ActionSoFar, 'state' | 'why'> {
  if (outcome === 'done') return { state: 'done', why: null }
  if (outcome === 'failed') return { state: 'undone', why: detail }
  switch (status) {
    case 'pending':
      return { state: 'pending', why: null }
    case 'allowed':
    case 'approved':
      return { state: 'let', why: null }
    case 'rejected':
      return { state: 'rejected', why: 'No lo ha aprobado quien tenía que decidirlo.' }
    default:
      return { state: 'undone', why: 'Ha caducado sin que nadie lo apruebe.' }
  }
}
