import { isDeepStrictEqual } from 'node:util'
import { type AgentPlace, type AgentState, type EventActor, sinceOf } from '@office/contracts'
import type { AgentLive } from '@office/contracts/api'
import { asc, eq, sql } from 'drizzle-orm'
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
      heartbeatAt: sql`clock_timestamp()`,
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
