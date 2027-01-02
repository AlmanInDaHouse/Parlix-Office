import { type JsonValue, TOOLS, type ToolName } from '@office/contracts'
import type { Approval, ApprovalRevision } from '@office/contracts/api'
import type * as z from 'zod'
import { wakeFlow } from '../../flows/index.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { lockAgents } from '../agents/index.ts'
import { writeAudit } from '../audit/index.ts'
import { toldOf } from './audit-words.ts'
import { visible } from './content.ts'
import { takeToDecide } from './decide.ts'
import { askGate } from './gate.ts'
import { ACTION_FLOW, openAction, proposalOf } from './open.ts'
import type { OutsideTools } from './outside.ts'
import { prepare } from './propose.ts'
import { findApproval, toApproval } from './read.ts'
import { settle } from './settle.ts'
import type { ActionRow } from './tables.ts'
import type { TasksOfActions } from './tasks.ts'
import { toldPeople } from './words.ts'

type Json = Record<string, JsonValue>

/**
 * What a person may write in the place of an agent: what the client is going to read. The rest is what it is about,
 * and for something else there is saying no.
 */
const WRITTEN: { readonly [T in ToolName]?: readonly string[] } = { 'mail.reply': ['body'] }

/**
 * Changes what an agent was going to do. What had been asked for never changes, because somebody may have it in front:
 * it is over, and there is another one in its place, for the same reason and with the same data, that somebody has to
 * approve. That may be the same person.
 */
export function reviseApproval(
  context: OrgContext,
  approvalId: string,
  { contentHash, args }: ApprovalRevision,
  { tasks, outside }: { tasks: TasksOfActions; outside: OutsideTools },
): Promise<Approval> {
  return context.run(async (tx) => {
    const { taskId } = await findApproval(tx, context, approvalId, tasks)
    const revised = await tasks.change(tx, taskId, async (isOver) => {
      const row = await takeToDecide(tx, context, approvalId, contentHash, isOver)
      const tool = row.tool as ToolName
      const wanted = { ...proposalOf(row), args: { ...row.args, ...asRevised(row, args) } }
      const agent = (await lockAgents(tx, [row.agentId])).get(row.agentId)
      const how = outside[tool]
      if (!agent || !how) throw new ApiFailure('conflict', 'Esto ya no se puede hacer.')
      const prepared = await prepare(tx, how, { agent, taskId, args: wanted.args }, tool)
      const verdict = await askGate(tx, agent.id, tool, { dataUsed: row.dataUsed, ...prepared })
      // Nobody is asked to approve what would not be done afterwards.
      if (verdict.answer === 'refuse') {
        throw new ApiFailure('conflict', toldPeople(verdict.rule, tool))
      }
      const { resolved, recipient, answering } = prepared
      const after = await openAction(tx, { ...wanted, resolved, recipient, answering }, row.rule)
      const by = context.actor
      await settle(tx, row, { status: 'superseded', by, supersededBy: after.id })
      await writeAudit(tx, {
        actor: by,
        action: 'approval.revised',
        ...toldOf(row, 'revised', [
          { label: 'Qué pasa ahora', value: 'Hay que aprobar el cambio.' },
        ]),
      })
      await wakeFlow(tx, ACTION_FLOW, row.id)
      return after
    })
    return toApproval(tx, context, revised, tasks)
  })
}

/** What they have written, clean and as the tool wants it, when it is something else than what there was. */
function asRevised({ tool, args: before }: ActionRow, args: Json): Json {
  const written = WRITTEN[tool as ToolName] ?? []
  const format: Record<string, z.ZodType> = TOOLS[tool as ToolName].input.shape
  const after: Json = {}
  for (const [name, value] of Object.entries(visible(args) as Json)) {
    if (!written.includes(name)) {
      throw new ApiFailure('invalid', 'Solo se puede cambiar lo que va a leer el cliente.')
    }
    const { data, error } = format[name]?.safeParse(value) ?? {}
    const message = error?.issues[0]?.message
    if (message) throw new ApiFailure('invalid', message, [{ path: ['args', name], message }])
    after[name] = data as JsonValue
  }
  if (Object.entries(after).every(([name, value]) => value === before[name])) {
    throw new ApiFailure('invalid', 'No has cambiado nada.')
  }
  return after
}
