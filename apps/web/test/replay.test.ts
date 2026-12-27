import type { AgentState, OfficeEvent } from '@office/contracts'
import type { AgentLive, ReplayStart } from '@office/contracts/api'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createReplay, loadReplay } from '../src/live/replay.ts'

const id = (n: number) => `0a000003-0000-4000-8000-${String(n).padStart(12, '0')}`
const taskId = '0a00000a-0000-4000-8000-000000000001'
const agent = (n: number): AgentLive => ({
  agentId: id(n),
  name: `Agente ${n}`,
  departmentId: null,
  orchestrator: false,
  color: '#aa5533',
  state: 'idle',
  place: { kind: 'desk' },
  slow: false,
  halted: false,
  detail: null,
  taskId: null,
  deadlineAt: null,
  since: '2026-12-27T08:00:00Z',
})
const base = (seq: number, at: string) => ({
  schema: 'office-event/1' as const,
  seq,
  at: `2026-12-27T09:${at}Z`,
  actor: { type: 'system' as const, id: null, label: 'x' },
})
const moves = (seq: number, at: string, who: number, state: AgentState): OfficeEvent => ({
  ...base(seq, at),
  type: 'agent.state',
  target: { type: 'agent', id: id(who) },
  taskId: null,
  data: {
    state,
    previous: null,
    place: { kind: 'desk' },
    slow: false,
    halted: false,
    detail: null,
    deadlineAt: null,
  },
})
const created = (seq: number, at: string): OfficeEvent => ({
  ...base(seq, at),
  type: 'task.created',
  target: null,
  taskId,
  data: { title: 'Oferta', origin: 'person', budgetUsd: 0.25 },
})
const start: ReplayStart = {
  from: '2026-12-27T09:00:00Z',
  to: '2026-12-27T09:10:00Z',
  afterSeq: 10,
  lastSeq: 14,
  agents: [agent(1), agent(2)],
  planVersion: 3,
}
const events = [
  created(11, '01:00'),
  moves(12, '02:00', 1, 'working'),
  moves(13, '04:00', 2, 'working'),
  moves(14, '06:00', 1, 'done'),
]
const time = (minute: string) => Date.parse(`2026-12-27T09:${minute}Z`)
const statesAt = (minute: string, replay = createReplay(start, events)) =>
  replay.at(time(minute)).agents.map(({ state }) => state)

describe('going back over a stretch of the past', () => {
  it('shows the office as it was at every moment, forwards and backwards', () => {
    const replay = createReplay(start, events)
    const seen = ['00:00', '02:00', '03:59', '04:00', '10:00', '03:00', '00:30'].map((minute) =>
      statesAt(minute, replay),
    )
    expect(seen).toEqual([
      ['idle', 'idle'],
      ['working', 'idle'],
      ['working', 'idle'],
      ['working', 'working'],
      ['done', 'working'],
      ['working', 'idle'],
      ['idle', 'idle'],
    ])
  })

  it('says what had just happened, and marks only what matters on the slider', () => {
    const replay = createReplay(start, events)
    expect(replay.at(time('00:30')).last).toBeNull()
    expect(replay.at(time('05:00')).last?.seq).toBe(13)
    expect(replay.marks.map(({ seq }) => seq)).toEqual([11])
  })

  it('keeps the order of the events when the clock of the server goes back', () => {
    const odd = [moves(11, '05:00', 1, 'working'), moves(12, '03:00', 1, 'done')]
    const replay = createReplay({ ...start, lastSeq: 12 }, odd)
    expect(statesAt('04:00', replay)).toEqual(['idle', 'idle'])
    expect(statesAt('05:00', replay)).toEqual(['done', 'idle'])
  })
})

describe('loading it', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('asks for every page up to the last event of the stretch, and for no more', async () => {
    const later = moves(15, '09:00', 1, 'idle')
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      const after = Number(new URL(url, 'http://x').searchParams.get('after'))
      return Response.json(
        url.startsWith('/api/office/replay')
          ? start
          : {
              events: [...events, later].filter(({ seq }) => seq > after).slice(0, 3),
              lastSeq: 15,
            },
      )
    })
    const replay = await loadReplay({ taskId })
    expect(asked).toEqual([
      `/api/office/replay?taskId=${taskId}`,
      '/api/events?after=10&limit=500',
      '/api/events?after=13&limit=500',
    ])
    expect(statesAt('09:30', replay)).toEqual(['done', 'working'])
    expect(replay.planVersion).toBe(3)
  })
})
