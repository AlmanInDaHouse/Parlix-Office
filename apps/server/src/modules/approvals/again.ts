import type { JsonValue, ToolName } from '@office/contracts'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { ApiFailure } from '../../http/failure.ts'
import { discardOutgoing, failedOutgoing } from '../../outbox/index.ts'
import { labelOf } from './so-far.ts'
import { type ActionRow, action } from './tables.ts'

// What can still be asked for in a part of a task, after what has already been asked for in it (spec 301).

/** The other times that somebody has done the same part, before the one that asks. */
export interface Before {
  /** In order: the last one is why it is being done again. */
  stepIds: readonly string[]
  /** It is done again because it did not pass its review, and not only because somebody turned down what it asked for. */
  isCorrection: boolean
}

/**
 * Whether an agent can still ask for this, and what it takes the place of: what it gives has not left and will not,
 * and whoever asks has to leave it superseded. It is not a rule of the gate, which looks at each action by itself:
 * this looks at the ones that came before, in this turn and in the other times that the part was done.
 *
 * To the fingerprint, a comma of difference is another one. Here it is the same one, because the client would get two.
 * So for each of them there is one: the last that was asked for, until it leaves or a person has had their say. And
 * whoever has been told no has one more chance, with something else.
 *
 * One client in two threads has asked for two things, and each has its answer.
 */
export async function makeRoom(
  tx: OrgTx,
  {
    tool,
    stepId,
    recipient,
    answering,
    contentHash,
  }: Pick<ActionRow, 'stepId' | 'recipient' | 'answering' | 'contentHash'> & { tool: ToolName },
  { stepIds, isCorrection }: Before,
): Promise<ActionRow[]> {
  const rows = await tx
    .select()
    .from(action)
    .where(and(eq(action.tool, tool), inArray(action.stepId, [...stepIds, stepId])))
    .orderBy(asc(action.id))
    .for('update')
  const label = labelOf({ tool })
  const where = whereOf(answering)
  const isNow = (one: ActionRow) => one.stepId === stepId
  // One of which it is not known in which thread it is counts as the same: it is better not to write than to write twice.
  const isForThem = (one: ActionRow) =>
    one.recipient === recipient &&
    (one.answering === answering || one.answering === null || answering === null)

  const isNo = ({ status }: ActionRow) => status === 'rejected' || status === 'expired'
  if (rows.some((one) => one.contentHash === contentHash && isNo(one))) {
    throw new ApiFailure(
      'conflict',
      'Eso mismo no lo ha aprobado quien tenía que decidirlo. Propón otra cosa, o sigue sin ello.',
    )
  }

  if (rows.some((one) => isNow(one) && isForThem(one) && one.status === 'rejected')) {
    throw new ApiFailure(
      'conflict',
      `Una persona acaba de decir que no a «${label}» ${where}. Termina tu parte sin ello: si puedes proponer otra cosa, se te dirá por qué.`,
    )
  }

  // When all that is wrong is what somebody turned down, what was for somebody else has nothing to do with it.
  const isDone = (one: ActionRow) => one.outcome === 'done'
  if (isCorrection && rows.some((one) => !isNow(one) && isDone(one) && !isForThem(one))) {
    throw new ApiFailure(
      'conflict',
      `«${label}» ya está hecho en esta parte, y no se hace dos veces. Sigue sin ello.`,
    )
  }

  const standing = rows.filter((one) => isForThem(one) && (isDone(one) || isWaiting(one)))
  const writtenTo = `«${label}» ya está hecho ${where}: ya le has escrito, y no se hace dos veces. Sigue sin ello.`
  // From the outbox only what the gate let by itself can still be taken back. What a person has approved stays.
  const isOut = (one: ActionRow) => isDone(one) && (!isNow(one) || one.status === 'approved')
  const out = standing.filter(isOut).map(({ id }) => id)
  if (out.length > 0) {
    // Nobody has written to them, and it would end up saying so. Nor can it write another one: whoever decides about
    // this one may send it again, and they would get both.
    const hasFailed = (await failedOutgoing(tx, out)).length > 0
    throw new ApiFailure(
      'conflict',
      hasFailed
        ? `«${label}» ${where} no ha podido salir, así que no le ha llegado nada. Lo resuelve una persona en «te esperan»: no propongas otro, que podrían llegarle los dos. Sigue sin ello, y al terminar di que no ha salido.`
        : writtenTo,
    )
  }
  const hasHadSay = (one: ActionRow) =>
    !isNow(one) ||
    one.status === 'approved' ||
    rows.some(
      ({ supersededBy, decidedBy }) => supersededBy === one.id && decidedBy?.type === 'user',
    )
  if (standing.some(hasHadSay)) {
    throw new ApiFailure(
      'conflict',
      `Una persona ya ha decidido cómo queda «${label}» ${where}. Sigue sin ello.`,
    )
  }

  const last = stepIds.at(-1)
  const chances = rows.filter((one) => one.stepId === last && one.status === 'rejected').length
  // One whose place another one has taken is the same one.
  const isSame = (one: ActionRow) => one.status === 'superseded' || standing.includes(one)
  const now = rows.filter((one) => isNow(one) && !isSame(one))
  if (!isCorrection && chances > 0 && now.length >= chances) {
    throw new ApiFailure(
      'conflict',
      `Ya has vuelto a proponer «${label}», y solo se puede una vez. Sigue sin ello.`,
    )
  }

  const done = standing.filter(isDone).map(({ id }) => id)
  const back = await discardOutgoing(tx, done, { isLeaving: 'leave' })
  // Also what is leaving right now, or may have got there: it is better not to write than to write twice.
  if (back.length < done.length) throw new ApiFailure('conflict', writtenTo)
  return standing
}

/** What tells apart what is asked for twice from what is asked for two things, for the agent. */
export const whereOf = (answering: string | null) =>
  answering === null ? 'para este destinatario' : 'en este hilo'

/** Nobody has carried it out yet, and somebody or the gate still may let it. */
const isWaiting = ({ status, outcome }: ActionRow) =>
  outcome === null && (status === 'pending' || status === 'allowed' || status === 'approved')

/** What somebody turned down of what a step had asked for, with why: for whoever does it again, and for nobody else. */
export async function rejectedIn(
  tx: OrgTx,
  stepId: string,
): Promise<{ id: string; label: string; args: Record<string, JsonValue>; note: string }[]> {
  const rows = await tx
    .select()
    .from(action)
    .where(and(eq(action.stepId, stepId), eq(action.status, 'rejected')))
    .orderBy(asc(action.requestedAt), asc(action.id))
  return rows.map((row) => ({
    id: row.id,
    label: labelOf(row),
    args: row.args,
    note: row.note ?? '',
  }))
}
