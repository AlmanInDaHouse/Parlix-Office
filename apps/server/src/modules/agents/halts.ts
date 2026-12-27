import type { EventActor } from '@office/contracts'
import type { HaltRequest } from '@office/contracts/api'
import { and, asc, eq, exists, inArray, isNull, or, sql } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { setAgentState } from './live.ts'
import { agent, agentState, halt } from './tables.ts'

/** One stop is enough, whatever its level: of the agent, of its department or of the whole company. */
const reachesAgent = or(
  and(isNull(halt.departmentId), isNull(halt.agentId)),
  eq(halt.departmentId, agent.departmentId),
  eq(halt.agentId, agent.id),
)
const isStopped = (tx: OrgTx) =>
  exists(tx.select({ one: sql`1` }).from(halt).where(reachesAgent)).mapWith(Boolean)

/**
 * Whether somebody has stopped this agent (R26). Whoever is about to do something for it asks this
 * first, in the same transaction if it can: a turn before each step, and the outbox before sending what
 * was approved. One that does not exist any more is stopped too.
 */
export async function isHalted(tx: OrgTx, agentId: string): Promise<boolean> {
  const [row] = await tx
    .select({ halted: isStopped(tx) })
    .from(agent)
    .where(eq(agent.id, agentId))
  return row?.halted ?? true
}

/** Adds or lifts one stop, and says whether anything has changed. The others stay as they were. */
export async function setHalt(
  tx: OrgTx,
  actor: EventActor,
  { scope, halted, reason }: HaltRequest,
): Promise<boolean> {
  await lockHalts(tx)
  const departmentId = scope.type === 'department' ? scope.id : null
  const agentId = scope.type === 'agent' ? scope.id : null
  const isThisOne = and(
    departmentId ? eq(halt.departmentId, departmentId) : isNull(halt.departmentId),
    agentId ? eq(halt.agentId, agentId) : isNull(halt.agentId),
  )
  const { rowCount } = halted
    ? await tx
        .insert(halt)
        .values({ departmentId, agentId, haltedBy: actor, reason: reason || null })
        .onConflictDoNothing()
    : await tx.delete(halt).where(isThisOne)
  if (!rowCount) return false
  await showHalts(tx, actor)
  return true
}

/** Two people stopping and starting at once would leave the office showing half of each. */
export const lockHalts = (tx: OrgTx) =>
  tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('halt'), hashtext(${tx.orgId}))`)

/**
 * Leaves the office showing who is stopped today. Whoever adds or lifts a stop, or puts an agent in
 * another department, calls it afterwards.
 */
export async function showHalts(tx: OrgTx, actor: EventActor) {
  const outdated = await tx
    .select({ agentId: agentState.agentId, halted: isStopped(tx) })
    .from(agentState)
    .innerJoin(agent, eq(agent.id, agentState.agentId))
    .where(sql`${agentState.halted} <> ${isStopped(tx)}`)
    .orderBy(asc(agentState.agentId))
  if (outdated.length === 0) return
  // All of them before the first event, and always in the same order: whoever writes an event holds the
  // counter of the company, and nobody can be waiting for an agent with it in their hands.
  const states = await tx
    .select()
    .from(agentState)
    .where(
      inArray(
        agentState.agentId,
        outdated.map(({ agentId }) => agentId),
      ),
    )
    .orderBy(asc(agentState.agentId))
    .for('update')
  const truth = new Map(outdated.map(({ agentId, halted }) => [agentId, halted]))
  for (const { agentId, state, slow, detail, taskId, deadlineAt } of states) {
    const halted = truth.get(agentId) ?? true
    await setAgentState(tx, { agentId, state, actor, slow, halted, detail, taskId, deadlineAt })
  }
}
