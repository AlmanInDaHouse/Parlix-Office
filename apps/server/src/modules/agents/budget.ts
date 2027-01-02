import type { EventActor, OfficeEventOf } from '@office/contracts'
import type { BudgetStop } from '@office/contracts/api'
import { eq, sql } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { recordEvent } from '../../events/index.ts'
import { type Levels, lowest } from './limits.ts'
import { setAgentState } from './live.ts'
import { dollars, micros, roundUp } from './money.ts'
import { type AgentRow, readLevels } from './policy.ts'
import { usage } from './tables.ts'
import { readSpent } from './usage.ts'

/** Whose turn a call belongs to, in which step it goes and who pays. */
export interface TurnRef {
  agentId: string
  stepId: string | null
  /** Null in a chat, which belongs to no task. */
  task: {
    id: string
    /** The one whose budget pays: itself or, when it came out of another one, that one. */
    budgetTaskId: string
    /** What it was given when it was created. */
    budgetUsd: number
    /** What a person has added since. It goes on top of every limit per task, or it would do nothing. */
    extraUsd: number
  } | null
}

const PARLIX: EventActor = { type: 'system', id: null, label: 'Parlix Office' }

/**
 * Sets aside the most that a call can cost, before making it. When it does not fit in one of the limits
 * it says which, and nothing is set aside. One at a time in each company: otherwise ten calls at once
 * would all see the same money.
 */
export async function reserve(
  tx: OrgTx,
  turn: TurnRef,
  { model, usd, at }: { model: string; usd: number; at: Date },
): Promise<{ usageId: string } | { stop: BudgetStop }> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('budget'), hashtext(${tx.orgId}))`)
  const found = await readLevels(tx, turn.agentId)
  if (!found) throw new Error(`No existe el agente ${turn.agentId}`)
  const { agent, levels } = found
  const amount = roundUp(usd)
  const spent = await readSpent(tx, agent, turn.task?.budgetTaskId ?? null, at)
  const fits = ({ spentUsd, limitUsd }: Limit) =>
    micros(spentUsd) + micros(amount) <= micros(limitUsd)
  const full = worstOf(limitsOf(turn, levels, spent).filter((limit) => !fits(limit)))
  if (full) {
    if (turn.task) await park(tx, agent, turn.task.id, full)
    const { said: _, ...stop } = full
    return { stop: { ...stop, neededUsd: amount } }
  }
  const [row] = await tx
    .insert(usage)
    .values({
      agentId: agent.id,
      departmentId: agent.departmentId,
      taskId: turn.task?.id ?? null,
      budgetTaskId: turn.task?.budgetTaskId ?? null,
      stepId: turn.stepId,
      model,
      usd: amount,
      at,
    })
    .returning({ id: usage.id })
  if (!row) throw new Error('La reserva no se ha guardado')
  return { usageId: row.id }
}

/**
 * Leaves a call with what it has really cost, also when it is more than what was set aside. When that is
 * not known, or nobody settles it, it keeps its whole reserve: it may have been charged.
 */
export async function settle(
  tx: OrgTx,
  usageId: string,
  cost: { usd: number | null; inputTokens: number; outputTokens: number },
) {
  const { usd, inputTokens, outputTokens } = cost
  await tx
    .update(usage)
    .set({
      inputTokens: believable(inputTokens),
      outputTokens: believable(outputTokens),
      ...(usd !== null && { usd: roundUp(usd), settled: true }),
    })
    .where(eq(usage.id, usageId))
}

/** What is not a number of tokens does not fit in the table, and would take the real cost along. */
const believable = (tokens: number) =>
  Number.isInteger(tokens) && tokens >= 0 && tokens < 2 ** 31 ? tokens : 0

interface Limit extends Omit<BudgetStop, 'neededUsd'> {
  /** What the bubble of the agent says, without the amount. */
  said: string
}

/**
 * The one to tell, of those that it does not fit in. With nothing left for today more money for the task would be of
 * no use, so that is first. Of the ones of the task, the one that takes more: with that, it fits in all of them.
 */
function worstOf(full: Limit[]): Limit | undefined {
  const over = ({ spentUsd, limitUsd }: Limit) => micros(spentUsd) - micros(limitUsd)
  return (
    full.find(({ period }) => period === 'day') ??
    full.toSorted((one, other) => over(other) - over(one))[0]
  )
}

/** Every limit that applies, from the widest to the narrowest. */
function limitsOf(
  { task }: TurnRef,
  { organization, department, agent }: Levels,
  spent: Awaited<ReturnType<typeof readSpent>>,
): Limit[] {
  const limits: (Omit<Limit, 'limitUsd'> & { limitUsd: number | null | undefined })[] = [
    {
      scope: 'day',
      period: 'day',
      said: 'La empresa ha llegado a su tope diario',
      limitUsd: organization.perDayUsd,
      spentUsd: spent.today,
    },
    {
      scope: 'department',
      period: 'day',
      said: 'Su departamento ha llegado a su tope diario',
      limitUsd: department?.perDayUsd,
      spentUsd: spent.departmentToday,
    },
    {
      scope: 'agent',
      period: 'day',
      said: 'Ha llegado a su tope diario',
      limitUsd: agent.perDayUsd,
      spentUsd: spent.agentToday,
    },
  ]
  if (task) {
    const withExtra = (limit: number | null | undefined) =>
      typeof limit === 'number' ? limit + task.extraUsd : null
    limits.push(
      {
        scope: 'task',
        period: 'task',
        said: 'Esta tarea ha llegado a su tope',
        // What the company gives today counts too: it may have been cut since the task was created.
        limitUsd: withExtra(lowest(task.budgetUsd, organization.perTaskUsd)),
        spentUsd: spent.task,
      },
      {
        scope: 'department',
        period: 'task',
        said: 'Su departamento ha llegado a su tope en esta tarea',
        limitUsd: withExtra(department?.perTaskUsd),
        spentUsd: spent.departmentInTask,
      },
      {
        scope: 'agent',
        period: 'task',
        said: 'Ha llegado a su tope en esta tarea',
        limitUsd: withExtra(agent.perTaskUsd),
        spentUsd: spent.agentInTask,
      },
    )
  }
  return limits.flatMap(({ limitUsd, ...limit }) =>
    typeof limitUsd === 'number' ? [{ ...limit, limitUsd }] : [],
  )
}

/** The agent stops and everybody sees why. Asking again for the same does not say it twice. */
async function park(
  tx: OrgTx,
  agent: AgentRow,
  taskId: string,
  { said, scope, limitUsd, spentUsd }: Limit,
) {
  const changed = await setAgentState(tx, {
    agentId: agent.id,
    state: 'budget_stopped',
    actor: PARLIX,
    taskId,
    detail: `${said}: ${dollars(limitUsd)}`,
  })
  if (!changed) return
  await recordEvent(tx, {
    type: 'budget.stopped',
    actor: PARLIX,
    target: targetOf(scope, agent, tx.orgId),
    taskId,
    data: { scope, limitUsd, spentUsd },
  })
}

function targetOf(
  scope: BudgetStop['scope'],
  agent: AgentRow,
  orgId: string,
): OfficeEventOf<'budget.stopped'>['target'] {
  if (scope === 'day') return { type: 'organization', id: orgId }
  if (scope === 'department' && agent.departmentId)
    return { type: 'department', id: agent.departmentId }
  return { type: 'agent', id: agent.id }
}
