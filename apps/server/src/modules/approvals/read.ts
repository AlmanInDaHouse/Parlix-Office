import type { DataUsed } from '@office/contracts'
import { type Approval, type ApprovalStatus, can } from '@office/contracts/api'
import type { OrgTx } from '../../db/index.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { documentsOpenTo } from '../knowledge/index.ts'
import { listPersonCards } from '../people/index.ts'
import { contentOf } from './open.ts'
import { findAction } from './settle.ts'
import type { ActionRow } from './tables.ts'
import type { TasksOfActions } from './tasks.ts'
import { RULE_TEXT } from './words.ts'

type Reader = Pick<OrgContext, 'session'>

/** Of its department, wherever the agent is today. Of none, only whoever decides for the whole company. */
export const mayDecide = ({ session }: Reader, { departmentId }: Pick<ActionRow, 'departmentId'>) =>
  can(session, 'approvals.decide', departmentId)

/**
 * One that somebody can see: because they can decide about it, or because they can read its task. Whoever cannot
 * gets the same as if there were none.
 */
export async function findApproval(
  tx: OrgTx,
  context: Reader,
  approvalId: string,
  { titles }: Pick<TasksOfActions, 'titles'>,
): Promise<ActionRow> {
  const row = await findAction(tx, approvalId)
  const isSeen =
    row &&
    row.rule !== null &&
    (mayDecide(context, row) || (await titles(tx, context.session, [row.taskId])).has(row.taskId))
  if (!isSeen) {
    throw new ApiFailure('not_found', 'Esa petición no existe, o no puedes verla.')
  }
  return row
}

export function readApproval(
  context: OrgContext,
  approvalId: string,
  tasks: Pick<TasksOfActions, 'titles'>,
): Promise<Approval> {
  return context.run(
    async (tx) =>
      toApproval(tx, context, await findApproval(tx, context, approvalId, tasks), tasks),
    { readOnly: true, isolationLevel: 'repeatable read' },
  )
}

export async function toApproval(
  tx: OrgTx,
  context: Reader,
  row: ActionRow,
  tasks: Pick<TasksOfActions, 'titles'>,
): Promise<Approval> {
  const [approval] = await toApprovals(tx, context, [row], tasks)
  if (!approval) throw new Error('La petición no está')
  return approval
}

/** As whoever asks can read them. Each one is an approval: what nobody had to look at is not here. */
export async function toApprovals(
  tx: OrgTx,
  context: Reader,
  rows: readonly ActionRow[],
  { titles }: Pick<TasksOfActions, 'titles'>,
): Promise<Approval[]> {
  const called = await titles(
    tx,
    context.session,
    rows.map(({ taskId }) => taskId),
  )
  const named = await whatIsNamed(
    tx,
    context,
    rows.flatMap(({ dataUsed }) => dataUsed),
  )
  return rows.map((row) => {
    const { rule, decidedBy, decidedAt } = row
    if (rule === null) throw new Error('Nadie tenía que aprobar esta acción')
    const isDecided = decidedBy !== null && decidedAt !== null
    return {
      id: row.id,
      // One that waits for nobody has no rule either.
      status: row.status as ApprovalStatus,
      agentId: row.agentId,
      agentName: row.agentName,
      departmentId: row.departmentId,
      taskId: row.taskId,
      taskTitle: called.get(row.taskId) ?? null,
      action: {
        schema: 'action/1',
        ...contentOf(row),
        reason: row.reason,
        dataUsed: row.dataUsed.map(named),
      },
      contentHash: row.contentHash,
      rule,
      ruleText: RULE_TEXT[rule],
      // With both times, it would say how long somebody took.
      requestedAt: isDecided ? null : row.requestedAt.toISOString(),
      expiresAt: isDecided ? null : row.expiresAt.toISOString(),
      decided: isDecided ? { by: decidedBy, at: decidedAt.toISOString(), note: row.note } : null,
      outcome: row.outcome && { status: row.outcome, detail: row.detail },
      supersededBy: row.supersededBy,
    }
  })
}

/** What an agent had in front that whoever looks could not open by themselves is told without its name. */
async function whatIsNamed(
  tx: OrgTx,
  context: Reader,
  used: readonly DataUsed[],
): Promise<(data: DataUsed) => DataUsed> {
  const idsOf = (kind: DataUsed['kind']) =>
    used.filter((data) => data.kind === kind).map(({ id }) => id)
  const documents = await documentsOpenTo(tx, context, idsOf('document'))
  // A record that has been deleted nobody can open, whoever they are.
  const people =
    idsOf('person').length > 0
      ? new Set((await listPersonCards(tx)).map(({ personId }) => personId))
      : new Set<string>()
  return (data) => {
    const isClosed =
      (data.kind === 'document' && !documents.has(data.id)) ||
      (data.kind === 'person' && !people.has(data.id))
    return isClosed ? { ...data, label: 'Algo que no puedes abrir' } : data
  }
}
