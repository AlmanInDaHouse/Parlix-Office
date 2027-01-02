import type { Approval, ApprovalDecision } from '@office/contracts/api'
import type { OrgTx } from '../../db/index.ts'
import { wakeFlow } from '../../flows/index.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { writeAudit } from '../audit/index.ts'
import { toldOf } from './audit-words.ts'
import { ACTION_FLOW } from './open.ts'
import { findApproval, mayDecide, toApproval } from './read.ts'
import { lockAction, settle } from './settle.ts'
import type { ActionRow } from './tables.ts'
import type { TasksOfActions } from './tasks.ts'

/**
 * What a person says about exactly what they had in front. Who has a say, whether somebody got there first and
 * whether it is still the same are looked at with the action in our hands: until then, all of it can change.
 */
export function decideApproval(
  context: OrgContext,
  approvalId: string,
  { decision, contentHash, note }: ApprovalDecision,
  tasks: TasksOfActions,
): Promise<Approval> {
  return context.run(async (tx) => {
    const { taskId } = await findApproval(tx, context, approvalId, tasks)
    const decided = await tasks.change(tx, taskId, async (isOver) => {
      const row = await takeToDecide(tx, context, approvalId, contentHash, isOver)
      const after = await settle(tx, row, {
        status: decision,
        by: context.actor,
        note: note || null,
      })
      await writeAudit(tx, {
        actor: context.actor,
        action: `approval.${decision}`,
        ...toldOf(after, decision),
      })
      await wakeFlow(tx, ACTION_FLOW, row.id)
      return after
    })
    return toApproval(tx, context, decided, tasks)
  })
}

/**
 * One that is still waiting, with the same content that whoever decides has seen. Nobody else touches it now. Whoever
 * closes a task takes it away; if somebody ever forgets, nobody decides about it either: that is `isOver`.
 */
export async function takeToDecide(
  tx: OrgTx,
  context: OrgContext,
  approvalId: string,
  seen: string,
  isOver: boolean,
): Promise<ActionRow> {
  const row = await lockAction(tx, approvalId)
  // As they are now: while they waited for their turn, they may have been left with less.
  if (!mayDecide(await context.again(tx), row)) {
    throw new ApiFailure('forbidden', 'Solo puede decidirlo quien lleva ese departamento.')
  }
  if (row.status !== 'pending') throw new ApiFailure('conflict', OVER[row.status])
  if (isOver) throw new ApiFailure('conflict', OVER.withdrawn)
  if (row.expiresAt <= new Date()) throw new ApiFailure('conflict', OVER.expired)
  if (row.contentHash !== seen) {
    throw new ApiFailure(
      'conflict',
      'Lo que se va a hacer no es lo que tenías delante. Míralo otra vez antes de decidir.',
    )
  }
  return row
}

const OVER: Record<Exclude<ActionRow['status'], 'pending'>, string> = {
  allowed: 'Nadie tiene que aprobar esto.',
  approved: 'Ya lo ha aprobado alguien.',
  rejected: 'Ya lo ha rechazado alguien.',
  expired: 'Ha caducado, y lo que caduca no se hace.',
  superseded: 'Ha cambiado lo que se iba a hacer, y hay otra petición en su lugar.',
  withdrawn: 'Ya no hace falta: se ha retirado.',
}
