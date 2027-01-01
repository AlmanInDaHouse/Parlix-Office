import { isDeepStrictEqual } from 'node:util'
import { type AgentPlace, type AgentState, type EventActor, sinceOf } from '@office/contracts'
import type { AgentLive } from '@office/contracts/api'
import { asc, eq, inArray, sql } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { recordEvent } from '../../events/index.ts'
import { orchestratorFirst } from './order.ts'
import { agent, agentState } from './tables.ts'

export interface AgentStateChange {
  agentId: string
  state: AgentState
  actor: EventActor
  /** Whatever is left out keeps its value, except `detail`, `taskId` and `deadlineAt`: those reset. */
  place?: AgentPlace
  slow?: boolean
  halted?: boolean
  detail?: string | null
  taskId?: string | null
  deadlineAt?: Date | null
}

/**
 * The only function that changes what an agent is doing. The new state and its `agent.state` event
 * go in the same transaction. Asking for the state it already has changes nothing and says nothing.
 */
export async function setAgentState(tx: OrgTx, change: AgentStateChange) {
  const [current] = await tx
    .select()
    .from(agentState)
    .where(eq(agentState.agentId, change.agentId))
    .for('update')
  if (!current) throw new Error(`No existe el agente ${change.agentId}`)

  const next = {
    state: change.state,
    place: change.place ?? current.place,
    slow: change.slow ?? false,
    halted: change.halted ?? current.halted,
    detail: change.detail ?? null,
    taskId: change.taskId ?? null,
    deadlineAt: change.deadlineAt ?? null,
  }
  const same = Object.entries(next).every(([key, value]) =>
    isDeepStrictEqual(value, current[key as keyof typeof next]),
  )
  if (same) return null

  await tx
    .update(agentState)
    .set({
      ...next,
      since: current.state === next.state ? current.since : sql`clock_timestamp()`,
    })
    .where(eq(agentState.agentId, change.agentId))
  return recordEvent(tx, {
    type: 'agent.state',
    actor: change.actor,
    target: { type: 'agent', id: change.agentId },
    taskId: next.taskId,
    data: {
      state: next.state,
      previous: current.state,
      place: next.place,
      slow: next.slow,
      halted: next.halted,
      detail: next.detail,
      deadlineAt: next.deadlineAt?.toISOString() ?? null,
    },
  })
}

/** Who an agent is, and how it is right now. */
export interface AgentNow {
  id: string
  name: string
  departmentId: string | null
  orchestrator: boolean
  state: AgentState
  halted: boolean
  detail: string | null
}

/**
 * Keeps the state of these agents until the transaction ends, and says which of them exist. Whoever is
 * going to write events calls it before the first one, with everybody it is going to change: an event
 * holds the counter of the company, and nobody can be waiting for an agent with it in their hands. Always
 * in the same order, so that two of them do not wait for each other.
 */
export async function lockAgents(
  tx: OrgTx,
  agentIds: readonly string[],
): Promise<Map<string, AgentNow>> {
  const rows = await tx
    .select({
      id: agent.id,
      name: agent.name,
      departmentId: agent.departmentId,
      orchestrator: agent.orchestrator,
      state: agentState.state,
      halted: agentState.halted,
      detail: agentState.detail,
    })
    .from(agentState)
    .innerJoin(agent, eq(agent.id, agentState.agentId))
    .where(inArray(agentState.agentId, [...new Set(agentIds)]))
    .orderBy(asc(agentState.agentId))
    .for('update', { of: agentState })
  return new Map(rows.map((row) => [row.id, row]))
}

/**
 * It is alive, and still at it. It says nothing to anybody, because nothing has changed. Only whoever is doing
 * what the agent does calls it: if somebody else could, it would look alive with nobody there.
 */
export async function beat(tx: OrgTx, agentId: string, at: Date) {
  await tx.update(agentState).set({ heartbeatAt: at }).where(eq(agentState.agentId, agentId))
}

/** For whoever looks after them: when each one gave its last sign of life, and whether somebody has stopped it. */
export async function readHeartbeats(tx: OrgTx) {
  const rows = await tx
    .select({
      agentId: agentState.agentId,
      at: agentState.heartbeatAt,
      halted: agentState.halted,
    })
    .from(agentState)
  return new Map(rows.map(({ agentId, ...row }) => [agentId, row]))
}

export async function listAgentsLive(tx: OrgTx): Promise<AgentLive[]> {
  const rows = await tx
    .select()
    .from(agent)
    .innerJoin(agentState, eq(agentState.agentId, agent.id))
    .orderBy(asc(agent.id))
  const agents = rows.map(({ agent: a, agent_state: s }) => ({
    agentId: a.id,
    name: a.name,
    departmentId: a.departmentId,
    orchestrator: a.orchestrator,
    color: a.color,
    state: s.state,
    place: s.place,
    slow: s.slow,
    halted: s.halted,
    detail: s.detail,
    taskId: s.taskId,
    deadlineAt: s.deadlineAt?.toISOString() ?? null,
    since: sinceOf(s.state, s.since.toISOString()),
  }))
  return agents.toSorted(orchestratorFirst)
}
