import type { OfficeEventOf } from '@office/contracts'
import type { AgentLive } from '@office/contracts/api'
import { describe, expect, it } from 'vitest'
import { type LiveState, receive } from '../src/live/store.ts'

const agent: AgentLive = {
  agentId: 'ag',
  name: 'Agente',
  departmentId: null,
  orchestrator: true,
  color: '#aa5533',
  state: 'idle',
  place: { kind: 'desk' },
  slow: false,
  halted: false,
  detail: null,
  taskId: null,
  deadlineAt: null,
  since: '2026-12-26T09:00:00Z',
}
const state: LiveState = {
  connection: 'live',
  recent: [],
  snapshot: {
    seq: 4,
    at: '2026-12-26T09:00:00Z',
    departments: [],
    people: [],
    devices: [],
    agents: [agent],
  },
}
const event = (seq: number): OfficeEventOf<'agent.state'> => ({
  schema: 'office-event/1',
  seq,
  at: '2026-12-26T09:01:00Z',
  type: 'agent.state',
  actor: { type: 'system', id: null, label: 'x' },
  target: { type: 'agent', id: 'ag' },
  taskId: null,
  data: {
    state: 'working',
    previous: 'idle',
    place: { kind: 'desk' },
    slow: false,
    halted: false,
    detail: 'Leyendo',
    deadlineAt: null,
  },
})

describe('receive', () => {
  it('applies the next event', () => {
    const next = receive(state, event(5))
    expect(next).toMatchObject({
      snapshot: { seq: 5, agents: [{ state: 'working', since: '2026-12-26T09:01:00Z' }] },
      recent: [{ seq: 5 }],
    })
  })

  it('ignores one it already has', () => {
    expect(receive(state, event(4))).toBe(state)
  })

  it('asks for a new snapshot when one is missing', () => {
    expect(receive(state, event(7))).toBe('gap')
    expect(receive({ ...state, snapshot: null }, event(1))).toBe('gap')
  })

  it('asks for a new snapshot when an agent it does not know does something', () => {
    const stranger = { ...event(5), target: { type: 'agent' as const, id: 'nuevo' } }
    expect(receive(state, stranger)).toBe('gap')
  })
})
