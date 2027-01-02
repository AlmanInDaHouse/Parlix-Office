import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { AgentLive } from '../src/api/index.ts'
import {
  agentWithoutDetails,
  applyOfficeEvent,
  OfficeEvent,
  type OfficeEventOf,
  withoutDetails,
} from '../src/index.ts'

const examples = JSON.parse(
  readFileSync(new URL('../examples/office-event.json', import.meta.url), 'utf8'),
) as { valid: { title: string; document: unknown }[] }
const events = examples.valid.map(({ title, document }) => ({
  title,
  event: OfficeEvent.parse(document),
}))
const example = <T extends OfficeEvent['type']>(type: T) => {
  const found = events.find(({ event }) => event.type === type)?.event
  if (!found) throw new Error(`no ${type} example`)
  return found as OfficeEventOf<T>
}

/** Anything with a space or an @ was written for people. Ids, dates and enums have neither. */
const written = (value: unknown): string[] => {
  if (typeof value === 'string') return /[\s@]/.test(value) ? [value] : []
  if (value === null || typeof value !== 'object') return []
  return Object.values(value).flatMap(written)
}

/** What would let anyone tie two events together: which task, which step, which card. */
const threads = ({ taskId, data }: OfficeEvent): unknown[] =>
  [
    taskId,
    ...Object.entries(data)
      .filter(([key]) => /^(step|handoff|approval|thread|message|outgoing)Id$/.test(key))
      .map(([, id]) => id),
  ].filter((id) => id !== null)

describe('an event for somebody who cannot read the work', () => {
  it('has an example of every type to look at', () => {
    const types = OfficeEvent.options.map((option) => option.shape.type.value)
    expect(new Set(events.map(({ event }) => event.type))).toEqual(new Set(types))
  })

  it.each(events)('keeps no text of the original: $title', ({ event }) => {
    const seen = JSON.stringify(withoutDetails(event).data)
    for (const text of written(event.data)) expect(seen).not.toContain(text)
  })

  it.each(events)('keeps nothing that ties it to another one: $title', ({ event }) => {
    const seen = JSON.stringify(withoutDetails(event))
    for (const id of threads(event)) expect(seen).not.toContain(`"${id}"`)
  })

  it.each(events)('is still a valid event that moves the same: $title', ({ event }) => {
    const reduced = withoutDetails(event)
    expect(OfficeEvent.safeParse(reduced).error?.issues ?? []).toEqual([])
    expect(reduced).toMatchObject({ seq: event.seq, at: event.at, type: event.type })
    if (event.type === 'agent.state' && reduced.type === 'agent.state') {
      const { deadlineAt, ...moves } = event.data
      expect(reduced.target).toEqual(event.target)
      expect(reduced.data).toMatchObject({ ...moves, detail: null })
      expect(reduced.data.deadlineAt).toBe(moves.state === 'waiting_person' ? null : deadlineAt)
    }
  })

  it('does not say who the client is', () => {
    const actor = { type: 'external', id: 'c-1', label: 'Ane Ugarte' } as const
    const seen = JSON.stringify(withoutDetails({ ...example('mail.received'), actor }))
    expect(seen).not.toMatch(/Ugarte|c-1/)
  })

  it('does not say who asked, approved or stopped anything', () => {
    for (const type of ['person', 'user'] as const) {
      const actor = { type, id: 'u-1', label: 'Nuria Campos' }
      for (const { event } of events) {
        // Of a mail that waits for somebody, that cannot even be said: see below.
        if (event.type === 'mail.changed') continue
        expect(JSON.stringify(withoutDetails({ ...event, actor }))).not.toMatch(/Nuria|u-1/)
      }
    }
  })
})

describe('what a colleague did with what they were given (section 12)', () => {
  const requested = example('handoff.requested')
  const resolved = example('handoff.resolved')
  const approved = example('approval.resolved')
  const step = example('task.step')
  const card = (n: number, person: string): OfficeEvent => ({
    ...requested,
    seq: n,
    taskId: `t-${n}`,
    target: { type: 'person', id: person },
    data: { ...requested.data, handoffId: `h-${n}` },
  })
  const answer = (
    seq: number,
    n: number,
    person: string,
    outcome: 'accepted' | 'returned' | 'expired',
  ): OfficeEvent => ({
    ...resolved,
    seq,
    taskId: `t-${n}`,
    actor: { type: 'person', id: person, label: person },
    target: { type: 'person', id: person },
    data: { handoffId: `h-${n}`, outcome, note: 'No me toca' },
  })
  /** The task goes on by closing, or by planning again when it has been given back. */
  const next = (seq: number, n: number, kind: 'close' | 'plan', index: number): OfficeEvent => ({
    ...step,
    seq,
    taskId: `t-${n}`,
    target: { type: 'agent', id: `agent-${n}` },
    data: {
      ...step.data,
      stepId: `s-${n}-${index}`,
      index,
      kind,
      status: kind === 'close' ? 'done' : 'started',
      costUsd: index / 1000,
    },
  })
  const seen = (stream: OfficeEvent[]) => stream.map(withoutDetails)

  it('looks the same whoever answered first, whatever they said and whatever came next', () => {
    const cards = [card(1, 'laura'), card(2, 'nuria')]
    const one = [
      ...cards,
      answer(3, 1, 'laura', 'accepted'),
      next(4, 1, 'close', 3),
      answer(5, 2, 'nuria', 'returned'),
      next(6, 2, 'plan', 5),
    ]
    const other = [
      ...cards,
      answer(3, 2, 'nuria', 'expired'),
      next(4, 2, 'plan', 7),
      answer(5, 1, 'laura', 'accepted'),
      next(6, 1, 'close', 2),
    ]
    expect(one).not.toEqual(other)
    expect(seen(one)).toEqual(seen(other))
  })

  it('a mail that somebody has decided about does not say who it was, not even to who reads it', () => {
    const changed = example('mail.changed')
    for (const type of ['person', 'user', 'agent', 'external'] as const) {
      const actor = { type, id: 'u-1', label: 'Nuria Campos' }
      expect(OfficeEvent.safeParse({ ...changed, actor }).success, type).toBe(false)
    }
    // Nor with the name of somebody behind what looks like the system.
    const actor = { type: 'system', id: 'u-1', label: 'Parlix Office' }
    expect(OfficeEvent.safeParse({ ...changed, actor }).success).toBe(false)
  })

  it('a mail that began to wait and the one that somebody decided about look like any two', () => {
    const changed = example('mail.changed')
    const other = {
      ...changed,
      target: { type: 'agent' as const, id: 'ag-otro' },
      taskId: 't-otra',
      data: { outgoingId: 'e-otro' },
    }
    expect(withoutDetails(changed)).toEqual(withoutDetails(other))
  })

  it('does not say by when they had to answer', () => {
    const state = example('agent.state')
    const deadlineAt = '2026-12-28T09:00:00Z'
    const waiting = { ...state.data, state: 'waiting_person', place: { kind: 'desk' }, deadlineAt }
    const events = [
      OfficeEvent.parse({ ...state, data: waiting }),
      { ...requested, data: { ...requested.data, dueAt: deadlineAt } },
    ]
    for (const event of events) {
      expect(JSON.stringify(event)).toContain(deadlineAt)
      expect(JSON.stringify(withoutDetails(event))).not.toContain(deadlineAt)
    }
  })

  it('cannot be read as an agent that goes slow: the slow one would be that person', () => {
    const { data, ...state } = example('agent.state')
    const slow = (value: 'waiting_person' | 'working') =>
      OfficeEvent.safeParse({ ...state, data: { ...data, state: value, slow: true } }).success
    expect(slow('working')).toBe(true)
    expect(slow('waiting_person')).toBe(false)
  })

  it('looks the same whoever decided an approval and whatever they decided', () => {
    const rejected: OfficeEvent = {
      ...approved,
      taskId: 't-9',
      actor: { type: 'user', id: 'u-9', label: 'Otra persona' },
      data: { approvalId: 'ap-9', decision: 'rejected', note: 'No' },
    }
    expect(seen([approved])).toEqual(seen([rejected]))
  })

  it('cannot be seen by looking at how long an agent stands at their desk', () => {
    const state = example('agent.state')
    const at = (value: 'waiting_person' | 'working', place: object) =>
      OfficeEvent.safeParse({ ...state, data: { ...state.data, state: value, place } }).success
    const visiting = { kind: 'visiting', type: 'person', id: 'laura' }
    expect(at('working', visiting)).toBe(true)
    expect(at('waiting_person', { kind: 'desk' })).toBe(true)
    expect(at('waiting_person', visiting)).toBe(false)
  })
})

describe('the office for somebody who cannot read the work', () => {
  const agent: AgentLive = {
    agentId: 'ag-atencion',
    name: 'Atención',
    departmentId: 'dep-atencion',
    orchestrator: false,
    color: '#336699',
    state: 'working',
    place: { kind: 'desk' },
    slow: false,
    halted: false,
    detail: 'Leyendo el correo de Hotel Miramar',
    taskId: 't-1',
    deadlineAt: null,
    since: '2026-12-26T08:00:00Z',
  }

  const moves = (state: AgentLive['state'], previous: AgentLive['state'], at: string) => {
    const event = example('agent.state')
    const target = { type: 'agent' as const, id: agent.agentId }
    const place = { kind: 'desk' as const }
    return { ...event, at, target, data: { ...event.data, place, state, previous } }
  }
  const after = (...stream: OfficeEvent[]) =>
    stream.reduce(applyOfficeEvent, [agent] as readonly AgentLive[])[0]

  // To answer and to approve are both of a person, and either of them would be timed.
  const forPeople = ['waiting_person', 'waiting_approval'] as const

  it.each(forPeople)(
    'says to nobody since when an agent is %s, and again when it is over',
    (state) => {
      const waits = moves(state, 'working', '2026-12-26T09:00:00Z')
      const stillWaits = moves(state, state, '2026-12-26T09:30:00Z')
      const works = moves('working', state, '2026-12-26T10:00:00Z')
      expect(after(waits)?.since).toBeNull()
      expect(after(waits, stillWaits)?.since).toBeNull()
      expect(after(waits, stillWaits, works)?.since).toBe('2026-12-26T10:00:00Z')
    },
  )

  it('does not say it either when it goes from waiting for one thing to waiting for the other', () => {
    const asks = moves('waiting_person', 'working', '2026-12-26T09:00:00Z')
    const proposes = moves('waiting_approval', 'waiting_person', '2026-12-26T09:30:00Z')
    expect(after(asks, proposes)?.since).toBeNull()
  })

  it.each(forPeople)('is not a valid picture if it says so of one that is %s', (state) => {
    const valid = (change: Partial<AgentLive>) =>
      AgentLive.safeParse({ ...agent, ...change }).success
    expect(valid({})).toBe(true)
    expect(valid({ since: null })).toBe(false)
    expect(valid({ state, since: null })).toBe(true)
    expect(valid({ state })).toBe(false)
  })

  it('hides what it is working on, and nothing else', () => {
    const slow = { ...agent, deadlineAt: '2026-12-26T08:05:00Z' }
    expect(agentWithoutDetails(slow)).toEqual({ ...slow, detail: null, taskId: null })
  })

  it('hides by when a person has to answer, and since when they have it', () => {
    const waiting = {
      ...agent,
      state: 'waiting_person',
      deadlineAt: '2026-12-28T09:00:00Z',
    } as const
    expect(agentWithoutDetails(waiting)).toMatchObject({ deadlineAt: null, since: null })
    expect(agentWithoutDetails({ ...agent, state: 'waiting_approval' }).since).toBeNull()
  })

  it('is the same office, whether the events or the picture are cut', () => {
    const stream = events.map(({ event }) => event)
    const whole = stream.reduce(applyOfficeEvent, [agent] as readonly AgentLive[])
    const cut = stream.map(withoutDetails)
    expect(
      cut.reduce(applyOfficeEvent, [agentWithoutDetails(agent)] as readonly AgentLive[]),
    ).toEqual(whole.map(agentWithoutDetails))
  })
})
