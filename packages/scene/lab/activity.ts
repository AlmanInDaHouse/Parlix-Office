import { type AgentPlace, sinceOf } from '@office/contracts'
import type { AgentLive } from '@office/contracts/api'
import type { SceneSignal } from '../src/index.ts'
import type { LabScene } from './scene.ts'

/** Something that happens in the lab. In the real office each one is an event of the database. */
export interface Activity {
  agents: readonly AgentLive[]
  signal: SceneSignal | null
}

const AT_DESK = ['working', 'idle', 'waiting_person', 'working', 'done'] as const
const DOING = ['Leo un correo', 'Preparo la oferta', 'Reviso el equipo', 'Redacto la respuesta']

/**
 * Sends some agents to see somebody and brings back the ones that were away. `count` is how many
 * change at once; the same turn always does the same, so that a measure can be repeated.
 */
export function nextActivity(
  scene: Pick<LabScene, 'people'>,
  agents: readonly AgentLive[],
  turn: number,
  count = 1,
): Activity {
  const next = [...agents]
  const hosts = [
    ...scene.people.map(({ personId }) => ({ type: 'person' as const, id: personId })),
    ...agents.map(({ agentId }) => ({ type: 'agent' as const, id: agentId })),
  ]
  for (let step = turn * count; step < (turn + 1) * count; step++) {
    const index = (step * 7) % next.length
    const agent = next[index]
    if (!agent) continue
    const [host] = hosts
      .slice((step * 11 + 3) % hosts.length)
      .concat(hosts)
      .filter(({ id }) => id !== agent.agentId)
    const leaves = agent.place.kind === 'desk' && host !== undefined
    const place: AgentPlace = leaves ? { kind: 'visiting', ...host } : { kind: 'desk' }
    // Waiting for a person is done at the own desk, never standing next to theirs.
    const state = leaves ? 'working' : (AT_DESK[step % AT_DESK.length] ?? 'idle')
    next[index] = {
      ...agent,
      place,
      state,
      detail: state === 'idle' ? null : (DOING[step % DOING.length] ?? null),
      since: sinceOf(state, new Date(Date.UTC(2026, 11, 27, 9) + step * 1000).toISOString()),
    }
  }
  return { agents: next, signal: nextSignal(agents, turn) }
}

/** Work that goes from the desk of one agent to the desk of another. */
export function nextSignal(agents: readonly AgentLive[], turn: number): SceneSignal | null {
  const [from, to] = [agents[turn % agents.length], agents[(turn * 3 + 1) % agents.length]]
  if (!from || !to || from === to) return null
  return {
    // Never the same number again, also after loading the page once more.
    id: Date.now() * 100 + (turn % 100),
    from: { type: 'agent', id: from.agentId },
    to: { type: 'agent', id: to.agentId },
  }
}
