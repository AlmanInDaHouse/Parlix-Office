import type { AgentOption, ContextPart, DataUsed } from '@office/contracts'
import { type StepContext, withheldPart } from '@office/contracts/api'
import { and, inArray } from 'drizzle-orm'
import { isUuid, type OrgTx } from '../../db/index.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { agentsSeenBy, type ContextPiece, readContext } from '../agents/index.ts'
import { threadsOpenTo } from '../comms/index.ts'
import { documentsOpenTo, reachOfReader } from '../knowledge/index.ts'
import { listPersonCards } from '../people/index.ts'
import { askedForTask, findTask, readableBy } from './read.ts'
import { stepsOf } from './steps.ts'
import { task } from './tables.ts'

/**
 * «Qué sabía cuando lo hizo», word for word. Reading a task does not open what its agents had in front: of what
 * somebody could not open by themselves, they only get to know that it was there.
 */
export function readStepContext(
  context: OrgContext,
  { taskId, stepId }: { taskId: string; stepId: string },
): Promise<StepContext> {
  return context.run(
    async (tx) => {
      const row = await findTask(tx, context, taskId)
      const isIts = (await stepsOf(tx, row.id)).some(({ id }) => id === stepId)
      const given = isIts ? await readContext(tx, stepId) : null
      if (!given) {
        throw new ApiFailure(
          'not_found',
          'Esta tarea no tiene ese paso, o en él no hubo que saber nada.',
        )
      }
      const isOpen = await whatCanOpen(tx, context, given.pieces)
      return {
        stepId,
        agentName: given.agentName,
        model: given.model,
        tools: given.tools,
        parts: given.pieces.map((piece) =>
          isOpen(piece) ? { part: piece.part, withheld: false } : withheldPart(piece.part),
        ),
        createdAt: given.createdAt.toISOString(),
      }
    },
    { readOnly: true, isolationLevel: 'repeatable read' },
  )
}

/** Whatever it does not know how to tell stays closed. */
async function whatCanOpen(
  tx: OrgTx,
  context: OrgContext,
  pieces: readonly ContextPiece[],
): Promise<(piece: ContextPiece) => boolean> {
  const people = new Set((await listPersonCards(tx)).map(({ personId }) => personId))
  /** A record that has been deleted nobody can open, whoever they are. */
  const isOfNobodyGone = ({ dataUsed }: ContextPiece) =>
    dataUsed.every(({ kind, id }) => kind !== 'person' || people.has(id))
  if (reachOfReader(context) === null) return isOfNobodyGone
  const used = pieces.flatMap(({ dataUsed }) => dataUsed)
  const documents = await documentsOpenTo(
    tx,
    context,
    used.filter(({ kind }) => kind === 'document').map(({ id }) => id),
    askedForTask,
  )
  // A mail and what came out of reading it are for whoever can read its thread, and for nobody else.
  const threads = await threadsOpenTo(tx, context, [
    ...used.filter(({ kind }) => kind === 'mail').map(({ id }) => id),
    ...pieces.flatMap(({ part: { kind, sourceId } }) =>
      (kind === 'mail' || kind === 'reading') && sourceId ? [sourceId] : [],
    ),
  ])
  const agents = await agentsSeenBy(tx, context)
  const others = await tasksClosedTo(tx, context, pieces)

  function isTheirs({ kind, sourceId, text }: ContextPart): boolean {
    switch (kind) {
      // How an agent is set up. The rules of the house are of no agent, and everybody works with them.
      case 'instructions':
        return sourceId === null || agents.has(sourceId)
      case 'agents':
        return (JSON.parse(text) as AgentOption[]).every(({ id }) => agents.has(id))
      case 'previous':
        return sourceId !== null && !others.has(sourceId)
      case 'mail':
      case 'reading':
        return sourceId !== null && threads.has(sourceId)
      default:
        return true
    }
  }
  // The records, whole, are for everybody in the company to see.
  const isOpen = ({ kind, id }: DataUsed) =>
    kind === 'person' ||
    (kind === 'document' && documents.has(id)) ||
    (kind === 'mail' && threads.has(id))
  return (piece) => isOfNobodyGone(piece) && piece.dataUsed.every(isOpen) && isTheirs(piece.part)
}

/** What a step before left done may be the result of another task, which not everybody who reads this one reads. */
async function tasksClosedTo(
  tx: OrgTx,
  context: OrgContext,
  pieces: readonly ContextPiece[],
): Promise<Set<string>> {
  const ids = pieces.flatMap(({ part: { kind, sourceId } }) =>
    kind === 'previous' && isUuid(sourceId ?? '') ? (sourceId ?? '') : [],
  )
  const read = (condition?: ReturnType<typeof readableBy>) =>
    tx
      .select({ id: task.id })
      .from(task)
      .where(and(inArray(task.id, ids), condition))
  const open = new Set((await read(readableBy(context))).map(({ id }) => id))
  return new Set((await read()).map(({ id }) => id).filter((id) => !open.has(id)))
}
