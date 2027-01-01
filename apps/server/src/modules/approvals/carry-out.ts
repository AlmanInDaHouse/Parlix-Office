import type { ToolName } from '@office/contracts'
import { eq, sql } from 'drizzle-orm'
import { isOutage, type OrgTx } from '../../db/index.ts'
import { type Flow, wakeFlow } from '../../flows/index.ts'
import { ApiFailure } from '../../http/failure.ts'
import { wakeOutgoing } from '../../outbox/index.ts'
import { report } from '../../report.ts'
import { costOfSteps, isHalted, lockAgents } from '../agents/index.ts'
import { writeAudit } from '../audit/index.ts'
import { cut } from '../knowledge/index.ts'
import { toldOf } from './audit-words.ts'
import { hashOf } from './content.ts'
import { askGate } from './gate.ts'
import { ACTION_FLOW, agentOf, contentOf, openAction } from './open.ts'
import type { OutsideTools } from './outside.ts'
import { prepare } from './propose.ts'
import { findAction, lockAction, PARLIX, settle } from './settle.ts'
import { openOf } from './so-far.ts'
import { type ActionRow, action } from './tables.ts'
import type { TasksOfActions } from './tasks.ts'
import { toldPeople } from './words.ts'

/** Whoever decides wakes it, and a lost call is made again: this is only in case. */
const A_DAY_S = 86_400

export interface ActionDependencies {
  outside: OutsideTools
  tasks: Pick<TasksOfActions, 'change'>
  now?: () => Date
}

/**
 * An action from when it is asked for until it is over: it waits for a person, when the gate says so, and carries
 * it out. There is no model in it. All it knows is in the table, so it looks, does what there is to do and sleeps;
 * and since carrying it out and writing it down are the same transaction, dying half way leaves neither.
 */
export const openActionFlow = (dependencies: ActionDependencies): Flow => ({
  ...ACTION_FLOW,
  async run(flow, actionId) {
    for (;;) {
      const seconds = await flow.withOrg('carry out', (tx) => goOn(tx, actionId, dependencies))
      if (seconds === null) return
      await flow.waitForWake(seconds)
    }
  },
})

type Next = { do: 'end' } | { do: 'wait'; seconds: number } | { do: 'expire' } | { do: 'carry out' }

/** What there is to do with it, by what is written down. */
function nextOf({ status, outcome, expiresAt }: ActionRow, now: Date): Next {
  if (outcome !== null) return { do: 'end' }
  if (status === 'allowed' || status === 'approved') return { do: 'carry out' }
  if (status !== 'pending') return { do: 'end' }
  const left = (expiresAt.getTime() - now.getTime()) / 1000
  return left > 0 ? { do: 'wait', seconds: Math.min(left, A_DAY_S) } : { do: 'expire' }
}

/** Does what there is to do. Says for how long there is nothing else, or null if it is over. */
async function goOn(
  tx: OrgTx,
  actionId: string,
  { outside, tasks, now = () => new Date() }: ActionDependencies,
): Promise<number | null> {
  const seen = await findAction(tx, actionId)
  const first = seen && nextOf(seen, now())
  if (!first || first.do === 'end') return null
  if (first.do === 'wait') return first.seconds
  return tasks.change(tx, seen.taskId, async (isOver) => {
    // Looked at again with the task in our hands: until then, somebody could be deciding.
    const row = await lockAction(tx, actionId)
    const next = nextOf(row, now())
    if (next.do === 'end') return null
    if (next.do === 'wait') return next.seconds
    if (next.do === 'expire') {
      await settle(tx, row, { status: 'expired', by: PARLIX })
      const what = { actor: PARLIX, action: 'approval.expired', ...toldOf(row, 'expired') }
      await writeAudit(tx, what)
      return null
    }
    if (isOver) {
      // Whoever closes a task takes this away. If somebody ever forgets, it is not done either.
      await settle(tx, row, { status: 'withdrawn', by: PARLIX })
      return null
    }
    try {
      return await tx.transaction((inner) =>
        carryOut(Object.assign(inner, { orgId: tx.orgId }), outside, row),
      )
    } catch (error) {
      if (isOutage(error)) throw error
      await fail(tx, row, error)
      return null
    }
  })
}

/**
 * Carries out exactly what was approved. Everything is looked at once more, because it may have been days: whether
 * its agent is stopped, what the gate says now and, by the fingerprint, whether it would still be the same.
 */
async function carryOut(
  tx: OrgTx,
  outside: OutsideTools,
  asked: ActionRow,
): Promise<number | null> {
  const tool = asked.tool as ToolName
  const agent = (await lockAgents(tx, [asked.agentId])).get(asked.agentId)
  if (!agent) throw new ApiFailure('conflict', 'El agente que lo pidió ya no existe.')
  // Whoever lets it go on wakes this: see `resumeActions`.
  if (await isHalted(tx, agent.id)) return A_DAY_S
  const how = outside[tool]
  if (!how) throw new ApiFailure('conflict', 'Parlix no sabe hacer esto todavía.')

  const wanted = { agent, taskId: asked.taskId, args: asked.args }
  const prepared = await prepare(tx, how, wanted, tool)
  const verdict = await askGate(tx, agent.id, tool, { dataUsed: asked.dataUsed, ...prepared })
  if (verdict.answer === 'refuse') throw new ApiFailure('forbidden', toldPeople(verdict.rule, tool))

  const { resolved, recipient } = prepared
  const isSame = hashOf({ ...contentOf(asked), resolved }) === asked.contentHash
  const isLet = asked.status === 'approved' || verdict.answer === 'allow'
  let row = asked
  if (!isSame || !isLet) {
    // What was approved is not what would be done. A person who had to be asked is asked again.
    const rule = verdict.answer === 'ask' ? verdict.rule : asked.rule
    row = await openAction(tx, { ...proposalOf(asked), resolved, recipient }, rule)
    await settle(tx, asked, { status: 'superseded', by: PARLIX, supersededBy: row.id })
    if (row.status === 'pending') return null
  }
  // With what the fingerprint has just been worked out from, and not with what the row says.
  await how.carryOut(tx, { ...wanted, resolved, id: row.id })
  await close(tx, row, null)
  return null
}

const proposalOf = ({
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
}: ActionRow) => ({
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

/** It is not going to be done. Nothing of it has happened, and its task has to get to know. */
async function fail(tx: OrgTx, row: ActionRow, error: unknown) {
  const isKnown = error instanceof ApiFailure
  if (!isKnown) report(`Falla la acción ${row.id}`, error)
  const why = isKnown
    ? error.message
    : 'Ha fallado algo dentro de Parlix al hacerlo, y no ha salido nada.'
  await close(tx, row, cut(why, 500))
}

/** Writes down how it went, or why it could not be: who, what, with what data, for how much and who let it. */
async function close(tx: OrgTx, row: ActionRow, why: string | null) {
  await tx
    .update(action)
    .set({
      outcome: why === null ? 'done' : 'failed',
      detail: why,
      carriedOutAt: sql`clock_timestamp()`,
    })
    .where(eq(action.id, row.id))
  const what = why === null ? 'done' : 'failed'
  await writeAudit(tx, {
    actor: agentOf(row),
    action: `action.${what}`,
    ...toldOf(row, what, why === null ? [] : [{ label: 'Por qué', value: why }]),
    // What it cost to come up with it: doing it costs nothing by itself.
    costUsd: (await costOfSteps(tx, [row.stepId])).get(row.stepId) ?? 0,
    ...(row.status === 'approved' && row.decidedBy && { approvedBy: row.decidedBy }),
  })
}

/**
 * Whoever starts these agents again calls it in the same transaction, and what had been let goes out: also what was
 * already in the outbox, which `holdStopped` was holding back.
 */
export async function resumeActions(tx: OrgTx, agentIds: readonly string[]): Promise<void> {
  if (agentIds.length === 0) return
  await wakeOutgoing(tx)
  const rows = await tx
    .select({ id: action.id })
    .from(action)
    .where(openOf(agentIds))
    .orderBy(action.id)
  for (const { id } of rows) await wakeFlow(tx, ACTION_FLOW, id)
}
