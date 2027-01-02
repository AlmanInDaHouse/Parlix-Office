import type { Action, EventActor } from '@office/contracts'
import type { OrgTx } from '../../db/index.ts'
import { recordEvent } from '../../events/index.ts'
import { type Flow, startFlow } from '../../flows/index.ts'
import { cut } from '../knowledge/index.ts'
import { hashOf } from './content.ts'
import type { AskingRule } from './rules.ts'
import { type ActionRow, action } from './tables.ts'

/** An action from when it is asked for until it is over. Its id is `action.id`. */
export const ACTION_FLOW = { name: 'approvals.action' } satisfies Pick<Flow, 'name'>

/** What is going to be done, by whom and for which task. */
export type NewAction = Pick<
  ActionRow,
  | 'taskId'
  | 'stepId'
  | 'agentId'
  | 'agentName'
  | 'departmentId'
  | 'tool'
  | 'effect'
  | 'args'
  | 'resolved'
  | 'reason'
  | 'dataUsed'
  | 'recipient'
  | 'answering'
>

/**
 * The only way in for an action, with what the gate has said of it: the rule that asks for a person, or null. It
 * is saved with its event, and with the flow that waits for somebody, or does it at once.
 */
export async function openAction(
  tx: OrgTx,
  wanted: NewAction,
  rule: AskingRule | null,
): Promise<ActionRow> {
  const [row] = await tx
    .insert(action)
    .values({
      ...wanted,
      contentHash: hashOf(wanted),
      rule,
      status: rule === null ? 'allowed' : 'pending',
    })
    .returning()
  if (!row) throw new Error('La acción no se ha guardado')
  if (rule !== null) {
    await recordEvent(tx, {
      type: 'approval.requested',
      actor: agentOf(row),
      target: { type: 'agent', id: row.agentId },
      taskId: row.taskId,
      data: {
        approvalId: row.id,
        tool: row.tool,
        effect: row.effect,
        reason: cut(row.reason, 300),
        expiresAt: row.expiresAt.toISOString(),
      },
    })
  }
  await startFlow(tx, ACTION_FLOW, row.id)
  return row
}

export const agentOf = ({ agentId, agentName }: Pick<ActionRow, 'agentId' | 'agentName'>) =>
  ({ type: 'agent', id: agentId, label: agentName }) satisfies EventActor

/** What somebody had asked for, for another one to take its place. What code adds is looked for again. */
export const proposalOf = ({
  taskId,
  stepId,
  agentId,
  agentName,
  departmentId,
  tool,
  effect,
  args,
  reason,
  dataUsed,
}: ActionRow): Omit<NewAction, 'resolved' | 'recipient' | 'answering'> => ({
  taskId,
  stepId,
  agentId,
  agentName,
  departmentId,
  tool,
  effect,
  args,
  reason,
  dataUsed,
})

/** What `canonicalActionContent` covers, as the contracts want it. */
export const contentOf = ({
  tool,
  effect,
  args,
  resolved,
}: Pick<ActionRow, 'tool' | 'effect' | 'args' | 'resolved'>): Pick<
  Action,
  'tool' | 'effect' | 'args' | 'resolved'
> => ({ tool, effect, args, resolved })
