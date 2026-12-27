import { randomUUID } from 'node:crypto'
import { OfficeEvent, type OfficePlan, type PlacedObject } from '@office/contracts'
import {
  EVENT_STREAM_PATH,
  OfficeSnapshot,
  PlanVersionInfo,
  type Role,
  type SavePlanRequest,
} from '@office/contracts/api'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ensureOrganization } from '../../src/db/index.ts'
import { setAgentState } from '../../src/modules/agents/index.ts'
import { readCurrentPlan, removeFromPlan } from '../../src/modules/office/index.ts'
import { placement } from '../../src/modules/office/tables.ts'
import { person } from '../../src/modules/people/tables.ts'
import { type Browser, openTestApp, type TestApp } from './app.ts'
import { fillEveryTable } from './fixtures.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let test: TestDatabase
let app: TestApp
beforeAll(async () => {
  test = await createTestDatabase()
  app = await openTestApp(test)
})
afterAll(async () => {
  await app?.close()
  await test?.destroy()
})

const system = { type: 'system' as const, id: null, label: 'Prueba' }

async function newCompany(role: Role = 'owner') {
  const orgId = randomUUID()
  await ensureOrganization(test.config, { id: orgId, name: orgId, slug: orgId })
  const { agentId, personId } = await test.database.withOrg(orgId, fillEveryTable)
  const { browser } = await app.signedIn({ name: 'Nuria', orgId, role })
  const say = (detail: string) =>
    test.database.withOrg(orgId, (tx) =>
      setAgentState(tx, { agentId, state: 'working', actor: system, detail }),
    )
  return { orgId, agentId, personId, browser, say }
}

/** Reads the stream like a browser would, until it has `count` events. */
async function readStream(browser: Browser, count: number, headers = {}, query = '') {
  const path = await browser.addressOf(EVENT_STREAM_PATH + query)
  const response = await browser.raw('GET', path, undefined, headers)
  expect(response.headers.get('content-type')).toContain('text/event-stream')
  const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader()
  if (!reader) throw new Error('El canal no tiene cuerpo')
  const events: { id: string | null; event: OfficeEvent }[] = []
  let text = ''
  const collect = async () => {
    while (events.length < count) {
      const { value, done } = await reader.read()
      if (done) break
      text += value
      const blocks = text.split('\n\n')
      text = blocks.pop() ?? ''
      for (const block of blocks) {
        const field = (name: string) => block.match(new RegExp(`^${name}: (.*)$`, 'm'))?.[1] ?? null
        const data = field('data')
        if (data) {
          events.push({ id: field('id'), event: OfficeEvent.parse(JSON.parse(data)) })
        }
      }
    }
    await reader.cancel().catch(() => {})
    return events
  }
  return { finished: collect() }
}

const details = (events: { event: OfficeEvent }[]) =>
  events.map(({ event }) => (event.type === 'agent.state' ? event.data.detail : event.type))

describe('the live channel', () => {
  it('delivers a change made straight in the database, by any process', async () => {
    const { browser, say } = await newCompany()
    const { finished } = await readStream(browser, 1)
    await say('Leyendo el correo')
    expect(details(await finished)).toEqual(['Leyendo el correo'])
  })

  it('resumes after Last-Event-ID: what happened while away arrives once and in order', async () => {
    const { browser, say, orgId } = await newCompany()
    const first = await say('uno')
    await say('dos')
    await say('tres')
    const stream = await readStream(browser, 3, { 'Last-Event-ID': String(first?.seq) })
    await say('cuatro')
    const events = await stream.finished
    expect(details(events)).toEqual(['dos', 'tres', 'cuatro'])
    expect(events.map(({ id }) => id)).toEqual(events.map(({ event }) => `${orgId}:${event.seq}`))
  })

  it('continues exactly where the snapshot ends', async () => {
    const { browser, say } = await newCompany()
    await say('antes')
    const snapshot = OfficeSnapshot.parse((await browser.call('getSnapshot')).data)
    expect(snapshot.agents[0]).toMatchObject({ state: 'working', detail: 'antes' })
    await say('después')
    const stream = await readStream(browser, 1, {}, `?after=${snapshot.seq}`)
    expect(details(await stream.finished)).toEqual(['después'])
  })

  it('does not leak to other companies', async () => {
    const [ours, theirs] = [await newCompany(), await newCompany()]
    const { finished } = await readStream(ours.browser, 1)
    await theirs.say('secreto')
    await ours.say('nuestro')
    expect(details(await finished)).toEqual(['nuestro'])
  })
})

describe('the plan', () => {
  const plan: OfficePlan = {
    schema: 'office-plan/1',
    tileMeters: 0.5,
    name: 'Nueva',
    floors: [
      { id: 'f', name: 'P', level: 0, heightMeters: 2.7, rooms: [], walls: [], objects: [] },
    ],
  }
  const save = (browser: Browser, body: SavePlanRequest) => browser.call('savePlan', { body })

  it('saves a new version and refuses to overwrite someone else’s', async () => {
    const { browser } = await newCompany()
    const saved = await save(browser, { plan, baseVersion: 1, note: null })
    expect(PlanVersionInfo.parse(saved.data)).toMatchObject({
      version: 2,
      savedBy: { label: 'Nuria' },
    })
    const late = await save(browser, { plan, baseVersion: 1, note: null })
    expect([late.status, late.error?.code]).toEqual([409, 'conflict'])
  })

  it('lets only one of many simultaneous saves win, and answers them all', async () => {
    const { browser } = await newCompany()
    await browser.open()
    const request = { plan, baseVersion: 1, note: null }
    // More than there are connections: whoever has its turn needs nothing from those who wait for it.
    const results = await Promise.all(Array.from({ length: 24 }, () => save(browser, request)))
    expect(results.map((response) => response.status).sort()).toEqual([200, ...Array(23).fill(409)])
  })

  it('explains what is wrong with a plan that breaks the rules', async () => {
    const { browser } = await newCompany()
    const room = {
      id: 'a',
      name: 'A',
      kind: 'common' as const,
      departmentId: null,
      rects: [{ x: 0, z: 0, w: 4, d: 4 }],
      floor: 'oak' as const,
      source: 'manual' as const,
    }
    const overlapping = {
      ...plan,
      floors: plan.floors.map((floor) => ({
        ...floor,
        rooms: [room, { ...room, id: 'b', name: 'B' }],
      })),
    }
    const { status, error } = await save(browser, { plan: overlapping, baseVersion: 1, note: null })
    expect(status).toBe(400)
    expect(error?.issues?.[0]).toEqual({
      path: ['plan', 'floors', 0, 'rooms', 1, 'rects'],
      message: '«B» se solapa con «A»',
    })
  })

  it('needs permission to save', async () => {
    const { browser } = await newCompany('employee')
    const { status, error } = await save(browser, { plan, baseVersion: 1, note: null })
    expect([status, error?.code]).toEqual([403, 'forbidden'])
  })

  const figure = (type: 'person' | 'agent' | 'device', id: string): PlacedObject => ({
    id: `figura-${type}`,
    piece: type === 'device' ? 'device.laptop' : `avatar.${type}`,
    position: { x: 1, z: 1 },
    rotation: 0,
    elevationMeters: 0,
    color: null,
    roomId: null,
    ref: { type, id },
    source: 'manual',
  })
  const planWith = (...objects: PlacedObject[]): OfficePlan => ({
    ...plan,
    floors: plan.floors.map((floor) => ({ ...floor, objects })),
  })

  it.each([
    ['someone who does not exist', async () => figure('person', randomUUID())],
    ['an id that is not even a uuid', async () => figure('person', 'laura')],
    ['a person of another company', async () => figure('person', (await newCompany()).personId)],
    ['a device, until there is an inventory', async () => figure('device', randomUUID())],
  ])('refuses to place %s', async (_case, stranger) => {
    const { browser, agentId } = await newCompany()
    const { status, error } = await save(browser, {
      plan: planWith(figure('agent', agentId), await stranger()),
      baseVersion: 1,
      note: null,
    })
    expect(status).toBe(400)
    expect(error?.issues?.map((issue) => issue.path)).toEqual([
      ['plan', 'floors', 0, 'objects', 1, 'ref'],
    ])
  })

  it('keeps every version, and restoring one adds a new one', async () => {
    const { browser, personId } = await newCompany()
    await save(browser, {
      plan: planWith(figure('person', personId)),
      baseVersion: 1,
      note: 'Con Laura',
    })
    await save(browser, { plan, baseVersion: 2, note: null })

    const restore = (version: number) => browser.call('restorePlanVersion', { params: { version } })
    const read = (version: number) => browser.call('getPlanVersion', { params: { version } })
    expect(PlanVersionInfo.parse((await restore(2)).data)).toMatchObject({
      version: 4,
      note: 'Recuperada la versión 2',
    })
    const { versions } = (await browser.call('listPlanVersions')).data
    expect(versions.map((info) => info.version)).toEqual([4, 3, 2, 1])
    const { current } = (await browser.call('getPlan')).data
    expect(current?.plan).toEqual((await read(2)).data.plan)
    // The last two are more than the database can count to. They are not there either.
    for (const missing of [9, 2_147_483_648, 99_999_999_999]) {
      expect((await read(missing)).status, String(missing)).toBe(404)
      expect((await restore(missing)).status, String(missing)).toBe(404)
    }
  })

  it('restores an old version without the people who are gone', async () => {
    const { browser, orgId, personId, agentId } = await newCompany()
    const both = planWith(figure('person', personId), figure('agent', agentId))
    await save(browser, { plan: both, baseVersion: 1, note: null })
    await save(browser, { plan, baseVersion: 2, note: null })
    await test.database.withOrg(orgId, (tx) => tx.delete(person).where(eq(person.id, personId)))

    const { data } = await browser.call('restorePlanVersion', { params: { version: 2 } })
    expect(data.note).toBe('Recuperada la versión 2, sin 1 elemento que ya no existe')
    const current = await test.database.withOrg(orgId, readCurrentPlan)
    expect(current?.plan.floors[0]?.objects.map((object) => object.ref?.id)).toEqual([agentId])
  })

  it('takes someone off the floor when their record is deleted', async () => {
    const { browser, orgId, personId } = await newCompany()
    const desk: PlacedObject = {
      ...figure('person', personId),
      id: 'mesa',
      piece: 'desk.straight-160',
      ref: null,
    }
    const body = { plan: planWith(desk, figure('person', personId)), baseVersion: 1, note: null }
    await save(browser, body)
    const after = await test.database.withOrg(orgId, async (tx) => {
      await removeFromPlan(tx, { type: 'person', id: personId }, system)
      await removeFromPlan(tx, { type: 'person', id: personId }, system)
      return { current: await readCurrentPlan(tx), seats: await tx.select().from(placement) }
    })
    expect(after.current?.info.version).toBe(3)
    expect(after.current?.plan.floors[0]?.objects.map((object) => object.id)).toEqual(['mesa'])
    expect(after.seats).toEqual([])
  })
})
