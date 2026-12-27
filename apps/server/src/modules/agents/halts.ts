import type { EventActor } from '@office/contracts'
import type { Halt, HaltRequest, HaltScope } from '@office/contracts/api'
import { and, asc, eq, exists, inArray, isNull, or, sql } from 'drizzle-orm'
import { isUuid, type OrgTx } from '../../db/index.ts'
import { requirePermission } from '../../http/api.ts'
import type { OrgContext } from '../../http/context.ts'
import { type AuditRecord, writeAudit } from '../audit/index.ts'
import { listDepartmentCards } from '../org/index.ts'
import { canSee } from './agents.ts'
import { nameOfDepartment } from './departments.ts'
import { refused } from './failures.ts'
import { setAgentState } from './live.ts'
import { inSpanish } from './order.ts'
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

/** Stops or starts again an agent, a department or the whole company, and leaves written who did it. */
export function haltAgents(context: OrgContext, request: HaltRequest): Promise<Halt[]> {
  return context.run(async (tx) => {
    const { subject, departmentId } = await findScope(tx, context, request.scope)
    if (await setHalt(tx, context.actor, request)) {
      await writeAudit(tx, {
        actor: context.actor,
        action: request.halted ? 'agents.halted' : 'agents.resumed',
        subject,
        departmentId,
        data: { reason: request.reason || null },
      })
    }
    return listHalts(tx, context)
  })
}

/** What is asked to be stopped, when it exists and whoever asks may stop it. */
async function findScope(
  tx: OrgTx,
  context: OrgContext,
  scope: HaltScope,
): Promise<Pick<AuditRecord, 'subject' | 'departmentId'>> {
  const missing = (message: string) => refused([{ path: ['scope', 'id'], message }])
  if (scope.type === 'organization') {
    requirePermission(context, 'agents.halt')
    const label = context.session.organization?.name ?? ''
    return { subject: { type: 'organization', id: context.orgId, label } }
  }
  if (scope.type === 'department') {
    requirePermission(context, 'agents.halt', scope.id)
    const label = await nameOfDepartment(tx, scope.id)
    if (label === null) throw missing('Ese departamento no existe.')
    return { subject: { type: 'department', id: scope.id, label }, departmentId: scope.id }
  }
  // It cannot go away before its stop is written down.
  const [row] = isUuid(scope.id)
    ? await tx.select().from(agent).where(eq(agent.id, scope.id)).for('key share')
    : []
  if (!row) throw missing('Ese agente no existe.')
  requirePermission(context, 'agents.halt', row.departmentId)
  return {
    subject: { type: 'agent', id: row.id, label: row.name },
    departmentId: row.departmentId,
  }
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

/**
 * What is stopped, who did it and why: first the whole company, then the departments and then the agents.
 * Each stop comes with the agents it reaches that whoever asks can look into. The one of the company is
 * for everybody, because all of them see the office still.
 */
export async function listHalts(tx: OrgTx, context: Pick<OrgContext, 'session'>): Promise<Halt[]> {
  const agents = (await tx.select().from(agent)).filter((one) => canSee(context, one))
  const departments = await listDepartmentCards(tx)
  const stops = (await tx.select().from(halt)).flatMap(({ departmentId, agentId, ...row }) => {
    const said = { by: row.haltedBy, reason: row.reason, at: row.haltedAt.toISOString() }
    const reached = agents.filter(
      (one) =>
        (agentId ?? one.id) === one.id && (departmentId ?? one.departmentId) === one.departmentId,
    )
    const agentIds = reached.map(({ id }) => id)
    if (departmentId) {
      // Also without agents: whoever adds one has to be able to find out why it does not start.
      if (!canSee(context, { departmentId, orchestrator: false })) return []
      const name = departments.find((one) => one.departmentId === departmentId)?.name ?? ''
      return { name, stop: { scope: { type: 'department', id: departmentId }, ...said, agentIds } }
    }
    if (agentId) {
      const [own] = reached
      if (!own) return []
      return { name: own.name, stop: { scope: { type: 'agent', id: agentId }, ...said, agentIds } }
    }
    return { name: '', stop: { scope: { type: 'organization' }, ...said, agentIds } }
  }) satisfies { name: string; stop: Halt }[]
  const levelOf = ({ stop }: { stop: Halt }) => WIDEST_FIRST.indexOf(stop.scope.type)
  return stops
    .toSorted((one, other) => levelOf(one) - levelOf(other) || inSpanish(one.name, other.name))
    .map(({ stop }) => stop)
}
const WIDEST_FIRST: readonly HaltScope['type'][] = ['organization', 'department', 'agent']
