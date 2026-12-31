import { randomUUID } from 'node:crypto'
import {
  type AgentPlace,
  AgentState,
  applyOfficeEvent,
  type OfficeEventDraft,
} from '@office/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ensureOrganization } from '../../src/db/index.ts'
import { createEventHub, lastSequence, readEvents, recordEvent } from '../../src/events/index.ts'
import { listAgentsLive, setAgentState } from '../../src/modules/agents/index.ts'
import { fillEveryTable } from './fixtures.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let test: TestDatabase
beforeAll(async () => {
  test = await createTestDatabase()
})
afterAll(() => test?.destroy())

const system = { type: 'system' as const, id: null, label: 'Prueba' }
const draft = (label = 'Prueba'): OfficeEventDraft => ({
  type: 'budget.stopped',
  actor: { ...system, label },
  target: { type: 'agent', id: 'a' },
  taskId: null,
  data: { scope: 'task', limitUsd: 1, spentUsd: 1 },
})

async function newCompany() {
  const id = randomUUID()
  await ensureOrganization(test.config, { id, name: id, slug: id })
  return id
}
const all = (orgId: string) =>
  test.database.withOrg(orgId, (tx) => readEvents(tx, { after: 0, limit: 500 }))

describe('the event log', () => {
  it('numbers each company from 1, without gaps, even with many writers at once', async () => {
    const [a, b] = [await newCompany(), await newCompany()]
    await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        test.database.withOrg(i % 4 === 0 ? b : a, (tx) => recordEvent(tx, draft())),
      ),
    )
    const sequence = (length: number) => Array.from({ length }, (_, i) => i + 1)
    expect((await all(a)).map((event) => event.seq)).toEqual(sequence(30))
    expect((await all(b)).map((event) => event.seq)).toEqual(sequence(10))
  })

  it('leaves no gap and no trace when the change is undone', async () => {
    const orgId = await newCompany()
    await test.database.withOrg(orgId, (tx) => recordEvent(tx, draft('uno')))
    await expect(
      test.database.withOrg(orgId, async (tx) => {
        await recordEvent(tx, draft('deshecho'))
        throw new Error('falla después')
      }),
    ).rejects.toThrow('falla después')
    await test.database.withOrg(orgId, (tx) => recordEvent(tx, draft('dos')))
    expect((await all(orgId)).map((e) => [e.seq, e.actor.label])).toEqual([
      [1, 'uno'],
      [2, 'dos'],
    ])
  })

  /**
   * The reason for the counter row. With a normal sequence, the slow transaction would take number 1,
   * the fast one would commit number 2 first, and whoever had read 2 would never look back for 1.
   */
  it('never commits a lower number after a higher one', async () => {
    const orgId = await newCompany()
    let releaseSlow = () => {}
    const slowMayFinish = new Promise<void>((resolve) => {
      releaseSlow = resolve
    })
    let slowHasNumber = () => {}
    const slowStarted = new Promise<void>((resolve) => {
      slowHasNumber = resolve
    })
    const slow = test.database.withOrg(orgId, async (tx) => {
      await recordEvent(tx, draft('lenta'))
      slowHasNumber()
      await slowMayFinish
    })
    await slowStarted
    const fast = test.database.withOrg(orgId, (tx) => recordEvent(tx, draft('rápida')))
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(await all(orgId), 'nadie ve el 2 antes que el 1').toEqual([])
    releaseSlow()
    await Promise.all([slow, fast])
    expect((await all(orgId)).map((e) => e.actor.label)).toEqual(['lenta', 'rápida'])
  })

  it('can be asked for between two dates, also the oddest ones that a date admits', async () => {
    const orgId = await newCompany()
    await test.database.withOrg(orgId, (tx) => recordEvent(tx, draft()))
    // The date of an event is always that of its clock, and it cannot be changed: these are copies.
    const admin = await test.connect('admin')
    for (const day of [2, 3, 4]) {
      await admin.query(
        `INSERT INTO event (org_id, seq, at, type, actor, target, task_id, data)
         SELECT org_id, $2, $3, type, actor, target, task_id, data FROM event WHERE org_id = $1 AND seq = 1`,
        [orgId, day, `2026-12-0${day}T10:00:00.250Z`],
      )
    }
    const between = async (from?: string, to?: string) => {
      const filter = { after: 1, limit: 500, from, to }
      const events = await test.database.withOrg(orgId, (tx) => readEvents(tx, filter))
      return events.map(({ seq }) => seq)
    }
    expect(await between('2026-12-03T10:00:00.250Z')).toEqual([3, 4])
    expect(await between(undefined, '2026-12-03T11:00:00.250+01:00')).toEqual([2, 3])
    expect(await between('2026-12-02T10:00:00.251Z', '2026-12-04T10:00:00.249Z')).toEqual([3])
    // There is no year 0 for Postgres. For the format of the API there is.
    expect(await between('0000-01-01T00:00:00Z', '9999-12-31T23:59:59Z')).toEqual([2, 3, 4])
    expect(await between(undefined, '0000-01-01T00:00:00Z')).toEqual([])
  })

  it('undoes the change when the event breaks the contract', async () => {
    const orgId = await newCompany()
    const broken = { ...draft(), data: { scope: 'moon' } } as unknown as OfficeEventDraft
    await expect(test.database.withOrg(orgId, (tx) => recordEvent(tx, broken))).rejects.toThrow()
    expect(await all(orgId)).toEqual([])
  })
})

describe('setAgentState', () => {
  it('saves the state and its event together, and says nothing when nothing changes', async () => {
    const orgId = await newCompany()
    const { agentId } = await test.database.withOrg(orgId, fillEveryTable)
    const change = { agentId, state: 'working' as const, actor: system, detail: 'Leyendo' }
    const before = await test.database.withOrg(orgId, lastSequence)
    const event = await test.database.withOrg(orgId, (tx) => setAgentState(tx, change))
    const repeated = await test.database.withOrg(orgId, (tx) => setAgentState(tx, change))

    expect(event).toMatchObject({
      type: 'agent.state',
      seq: before + 1,
      target: { type: 'agent', id: agentId },
      data: { state: 'working', previous: 'idle', detail: 'Leyendo', place: { kind: 'desk' } },
    })
    expect(repeated).toBeNull()
    expect(await test.database.withOrg(orgId, lastSequence)).toBe(before + 1)
    const [live] = await test.database.withOrg(orgId, listAgentsLive)
    expect(live).toMatchObject({ agentId, state: 'working', detail: 'Leyendo' })
  })
})

describe('replaying the events', () => {
  it('gives exactly the state the database has', async () => {
    const orgId = await newCompany()
    const { agentId } = await test.database.withOrg(orgId, fillEveryTable)
    const start = await test.database.withOrg(orgId, async (tx) => ({
      agents: await listAgentsLive(tx),
      seq: await lastSequence(tx),
    }))
    const places: AgentPlace[] = [
      { kind: 'desk' },
      { kind: 'visiting', type: 'person', id: 'laura' },
      { kind: 'room', roomId: 'reuniones' },
    ]
    // Every state with every place, with repetitions and partial changes in between.
    for (let i = 0; i < 24; i++) {
      const state = AgentState.options[(i * 5) % AgentState.options.length] ?? 'idle'
      const moves = i % 2 === 0 && { place: places[i % places.length] as AgentPlace }
      await test.database.withOrg(orgId, (tx) =>
        setAgentState(tx, {
          agentId,
          state,
          actor: system,
          slow: i % 4 === 1 && state !== 'waiting_person',
          halted: i % 6 === 2,
          detail: i % 3 === 0 ? `paso ${i}` : null,
          deadlineAt: i % 5 === 0 ? new Date(Date.UTC(2027, 0, i + 1)) : null,
          // Nobody waits standing at a person's desk.
          ...(state === 'waiting_person' ? { place: { kind: 'desk' as const } } : moves),
        }),
      )
    }
    const events = await test.database.withOrg(orgId, (tx) =>
      readEvents(tx, { after: start.seq, limit: 500 }),
    )
    const replayed = events.reduce(applyOfficeEvent, start.agents)
    const real = await test.database.withOrg(orgId, listAgentsLive)
    // The clock of the change and the one of its event are a moment apart.
    const withoutClock = (agents: typeof replayed) =>
      agents.map(({ since, ...rest }) => ({ ...rest, saysSince: since !== null }))
    expect(events.length).toBeGreaterThan(15)
    expect(withoutClock(replayed)).toEqual(withoutClock(real))
  })
})

describe('the event hub', () => {
  it('wakes the company of the event, not the others, and keeps notices that arrive early', async () => {
    const [a, b] = [await newCompany(), await newCompany()]
    const hub = await createEventHub(test.database)
    try {
      const [forA, forB] = [hub.subscribe(a), hub.subscribe(b)]
      const [wokenA, wokenB] = [forA.next(5000), forB.next(400)]
      await test.database.withOrg(a, (tx) => recordEvent(tx, draft()))
      expect(await wokenA).toBe('maybe-new')
      expect(await wokenB).toBe('timeout')

      await test.database.withOrg(a, (tx) => recordEvent(tx, draft()))
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(await forA.next(0), 'avisado mientras nadie esperaba').toBe('maybe-new')
    } finally {
      await hub.close()
    }
  })
})
