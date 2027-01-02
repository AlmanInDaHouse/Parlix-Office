import type { EventActor } from '@office/contracts'
import { can, type Halt, type HaltRequest, type HaltScope } from '@office/contracts/api'
import { and, asc, eq, exists, inArray, isNull, or, sql } from 'drizzle-orm'
import { isUuid, type OrgTx } from '../../db/index.ts'
import { requirePermission } from '../../http/api.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { type AuditRecord, writeAudit } from '../audit/index.ts'
import { listDepartmentCards } from '../org/index.ts'
import { canSee } from './agents.ts'
import { agentsIn, haltInWords } from './audit-words.ts'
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

/** The same for what was left by one that is not there any more: what is stopped is the company, or where it was. */
export async function isPlaceHalted(tx: OrgTx, departmentId: string | null): Promise<boolean> {
  const isCompany = isNull(halt.departmentId)
  const reachesIt = departmentId ? or(isCompany, eq(halt.departmentId, departmentId)) : isCompany
  const rows = await tx
    .select({ id: halt.id })
    .from(halt)
    .where(and(isNull(halt.agentId), reachesIt))
  return rows.length > 0
}

/** Stops or starts again an agent, a department or the whole company, and leaves written who did it. */
export function haltAgents(
  context: OrgContext,
  request: HaltRequest,
  { resumeWork }: { resumeWork(tx: OrgTx, agentIds: readonly string[]): Promise<void> },
): Promise<Halt[]> {
  return context.run(async (tx) => {
    const { subject, departmentId } = await findScope(tx, context, request.scope)
    const level = can(context.session, 'agents.halt') ? 'organization' : 'department'
    const { changed, resumed } = await setHalt(tx, context.actor, level, request)
    if (changed.length > 0) {
      const lifted = changed.map(({ level, haltedBy }) => ({ level, by: haltedBy.label }))
      await writeAudit(tx, {
        topic: 'agents',
        actor: context.actor,
        action: request.halted ? 'agents.halted' : 'agents.resumed',
        text: `${request.halted ? 'ha parado' : 'ha vuelto a poner en marcha'} ${agentsIn(subject)}`,
        details: haltInWords(request.reason, request.halted ? [] : lifted.map(({ by }) => by)),
        subject,
        departmentId,
        data: { reason: request.reason || null, ...(!request.halted && { lifted }) },
      })
    }
    // The last thing: whoever is woken has to find it all as it is going to be.
    await resumeWork(tx, resumed)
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

/**
 * Adds the stop of this level, or lifts the ones it has a say in: whoever may stop the whole company, all
 * of them; whoever runs the department, only those of that level. It gives back what has changed, and who can
 * go on working because of it. What somebody else has stopped, or in another scope, stays as it was.
 */
export async function setHalt(
  tx: OrgTx,
  actor: EventActor,
  level: Halt['level'],
  { scope, halted, reason }: HaltRequest,
): Promise<{ changed: (typeof halt.$inferSelect)[]; resumed: string[] }> {
  await lockHalts(tx)
  const departmentId = scope.type === 'department' ? scope.id : null
  const agentId = scope.type === 'agent' ? scope.id : null
  const changed = halted
    ? await tx
        .insert(halt)
        .values({ departmentId, agentId, level, haltedBy: actor, reason: reason || null })
        .onConflictDoNothing()
        .returning()
    : await lift(tx, level, { departmentId, agentId })
  return { changed, resumed: changed.length > 0 ? await showHalts(tx, actor) : [] }
}

async function lift(
  tx: OrgTx,
  level: Halt['level'],
  { departmentId, agentId }: Pick<typeof halt.$inferSelect, 'departmentId' | 'agentId'>,
) {
  const there = await tx
    .select()
    .from(halt)
    .where(
      and(
        departmentId ? eq(halt.departmentId, departmentId) : isNull(halt.departmentId),
        agentId ? eq(halt.agentId, agentId) : isNull(halt.agentId),
      ),
    )
  const own = there.filter((one) => level === 'organization' || one.level === level)
  const [other] = there
  if (other && own.length === 0) {
    throw new ApiFailure(
      'forbidden',
      `Lo ha parado ${other.haltedBy.label}, y solo lo reanuda quien puede parar toda la empresa.`,
    )
  }
  const ids = own.map(({ id }) => id)
  return tx.delete(halt).where(inArray(halt.id, ids)).returning()
}

/**
 * Refuses to do to an agent what would leave behind a stop that whoever asks cannot lift: it would start
 * again, or somebody would put another one like it in its place, and nobody would have lifted anything. To
 * move it leaves behind the stop of its department; to delete it, its own too. The one of the whole company
 * goes on reaching everybody. Whoever calls this has `lockHalts`, so that no stop gets in afterwards.
 */
export async function leaveNoHaltBehind(
  tx: OrgTx,
  { session }: Pick<OrgContext, 'session'>,
  { id, name, departmentId }: Pick<typeof agent.$inferSelect, 'id' | 'name' | 'departmentId'>,
  what: 'move' | 'delete',
): Promise<void> {
  if (can(session, 'agents.halt') || departmentId === null) return
  const ofDepartment = eq(halt.departmentId, departmentId)
  const [left] = await tx
    .select()
    .from(halt)
    .where(
      and(
        eq(halt.level, 'organization'),
        what === 'move' ? ofDepartment : or(ofDepartment, eq(halt.agentId, id)),
      ),
    )
    // Its own first: it is the one that whoever looks at the agent sees.
    .orderBy(asc(halt.agentId))
    .limit(1)
  if (!left) return
  const stopped = left.agentId ? `a «${name}»` : `el departamento de «${name}»`
  const act = what === 'move' ? 'cambiarlo de departamento' : 'borrarlo'
  throw new ApiFailure(
    'forbidden',
    `${left.haltedBy.label} ha parado ${stopped}. Mientras siga así, solo puede ${act} quien puede parar toda la empresa.`,
  )
}

/** Two people stopping and starting at once would leave the office showing half of each. */
export const lockHalts = (tx: OrgTx) =>
  tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('halt'), hashtext(${tx.orgId}))`)

/**
 * Leaves the office showing who is stopped today, and says who is not any more. Whoever adds or lifts a
 * stop, or puts an agent in another department, calls it afterwards.
 */
export async function showHalts(tx: OrgTx, actor: EventActor): Promise<string[]> {
  const outdated = await tx
    .select({ agentId: agentState.agentId, halted: isStopped(tx) })
    .from(agentState)
    .innerJoin(agent, eq(agent.id, agentState.agentId))
    .where(sql`${agentState.halted} <> ${isStopped(tx)}`)
    .orderBy(asc(agentState.agentId))
  if (outdated.length === 0) return []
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
  return outdated.flatMap(({ agentId, halted }) => (halted ? [] : agentId))
}

/**
 * What is stopped, who did it and why: first the whole company, then the departments and then the agents.
 * Of two that stop the same, first the one that fewer people can lift. Each stop comes with the agents it reaches that whoever asks can look into. The one of the company is
 * for everybody, because all of them see the office still.
 */
export async function listHalts(tx: OrgTx, context: Pick<OrgContext, 'session'>): Promise<Halt[]> {
  const agents = (await tx.select().from(agent)).filter((one) => canSee(context, one))
  const departments = await listDepartmentCards(tx)
  const stops = (await tx.select().from(halt)).flatMap(({ departmentId, agentId, ...row }) => {
    const { level, haltedBy: by, reason, haltedAt } = row
    const said = { level, by, reason, at: haltedAt.toISOString() }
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
  const width = ({ stop }: { stop: Halt }) => WIDEST_FIRST.indexOf(stop.scope.type)
  const level = ({ stop }: { stop: Halt }) => WIDEST_FIRST.indexOf(stop.level)
  return stops
    .toSorted(
      (one, other) =>
        width(one) - width(other) || inSpanish(one.name, other.name) || level(one) - level(other),
    )
    .map(({ stop }) => stop)
}
const WIDEST_FIRST: readonly HaltScope['type'][] = ['organization', 'department', 'agent']
