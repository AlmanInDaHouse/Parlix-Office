import type { JsonValue, ToolName } from '@office/contracts'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { ApiFailure } from '../../http/failure.ts'
import { labelOf } from './so-far.ts'
import { type ActionRow, action } from './tables.ts'

// What can still be asked for in a part of a task that has been done before (spec 301).

/** The other times that somebody has done the same part, before the one that asks. */
export interface Before {
  /** In order: the last one is why it is being done again. */
  stepIds: readonly string[]
  /** It is done again because it did not pass its review, and not only because somebody turned down what it asked for. */
  isCorrection: boolean
}

/**
 * Whether an agent can still ask for this. It is not a rule of the gate, which looks at each action by itself: this
 * looks at the ones that came before. What has been done is not done twice, however it is written this time; and
 * whoever has been told no has one more chance, with something else.
 */
export async function checkItIsNew(
  tx: OrgTx,
  {
    tool,
    stepId,
    recipient,
    contentHash,
  }: Pick<ActionRow, 'stepId' | 'recipient' | 'contentHash'> & { tool: ToolName },
  { stepIds, isCorrection }: Before,
): Promise<void> {
  const rows = await tx
    .select()
    .from(action)
    .where(and(eq(action.tool, tool), inArray(action.stepId, [...stepIds, stepId])))
  const label = labelOf({ tool })

  const isNo = ({ status }: ActionRow) => status === 'rejected' || status === 'expired'
  if (rows.some((one) => one.contentHash === contentHash && isNo(one))) {
    throw new ApiFailure(
      'conflict',
      'Eso mismo no lo ha aprobado quien tenía que decidirlo. Propón otra cosa, o sigue sin ello.',
    )
  }

  const before = rows.filter((one) => one.stepId !== stepId)
  // When all that is wrong is what somebody turned down, what was for somebody else has nothing to do with it.
  const isDone = before.some(
    (one) => one.outcome === 'done' && (isCorrection || one.recipient === recipient),
  )
  if (isDone) {
    throw new ApiFailure(
      'conflict',
      `«${label}» ya está hecho en esta parte, y no se hace dos veces. Sigue sin ello.`,
    )
  }

  const last = stepIds.at(-1)
  const chances = before.filter((one) => one.stepId === last && one.status === 'rejected').length
  // One whose place another one has taken is the same one.
  const now = rows.filter((one) => one.stepId === stepId && one.status !== 'superseded')
  if (!isCorrection && chances > 0 && now.length >= chances) {
    throw new ApiFailure(
      'conflict',
      `Ya has vuelto a proponer «${label}», y solo se puede una vez. Sigue sin ello.`,
    )
  }
}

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
