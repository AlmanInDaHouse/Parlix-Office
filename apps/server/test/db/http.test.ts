import { randomUUID } from 'node:crypto'
import { OfficeEvent, type OfficePlan, type PlacedObject } from '@office/contracts'
import {
  ApiError,
  EVENT_STREAM_PATH,
  endpoints,
  OfficeSnapshot,
  Permission,
  PlanVersion,
  PlanVersionInfo,
  type Session,
} from '@office/contracts/api'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ensureOrganization } from '../../src/db/index.ts'
import { createEventHub, type EventHub } from '../../src/events/index.ts'
import { createHttpApp } from '../../src/http/server.ts'
import { setAgentState } from '../../src/modules/agents/index.ts'
import { readCurrentPlan, removeFromPlan } from '../../src/modules/office/index.ts'
import { placement } from '../../src/modules/office/tables.ts'
import { person } from '../../src/modules/people/tables.ts'
import { serverParts } from './app.ts'
import { fillEveryTable } from './fixtures.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let test: TestDatabase
let hub: EventHub
beforeAll(async () => {
  test = await createTestDatabase()
  hub = await createEventHub(test.database)
})
afterAll(async () => {
  await hub?.close()
  await test?.destroy()
})

const system = { type: 'system' as const, id: null, label: 'Prueba' }

async function newCompany(grants = Permission.options as readonly Permission[]) {
  const orgId = randomUUID()
  await ensureOrganization(test.config, { id: orgId, name: orgId, slug: orgId })
  const { agentId, personId } = await test.database.withOrg(orgId, fillEveryTable)
  const session: Session = {
    user: { id: 'u', name: 'Nuria', email: 'n@x.example' },
    organization: { id: orgId, name: orgId, slug: orgId },
    organizations: [{ id: orgId, name: orgId, slug: orgId }],
    role: 'owner',
    personId: null,
    grants: grants.map((permission) => ({ permission, departmentIds: null })),
    models: 'simulated',
  }
  const app = createHttpApp({ ...serverParts(test), hub, resolveSession: async () => session })
  const say = (detail: string) =>
    test.database.withOrg(orgId, (tx) =>
      setAgentState(tx, { agentId, state: 'working', actor: system, detail }),
    )
  return { orgId, agentId, personId, app, say }
}

/** Reads the stream like a browser would, until it has `count` events. */
async function readStream(app: { request: typeof fetch }, count: number, headers = {}, query = '') {
  const abort = new AbortController()
  const response = await app.request(`${EVENT_STREAM_PATH}${query}`, {
    headers,
    signal: abort.signal,
  })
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
    abort.abort()
    return events
  }
  return { finished: collect() }
}

const details = (events: { event: OfficeEvent }[]) =>
  events.map(({ event }) => (event.type === 'agent.state' ? event.data.detail : event.type))

describe('the live channel', () => {
  it('delivers a change made straight in the database, by any process', async () => {
    const { app, say } = await newCompany()
    const { finished } = await readStream(app as never, 1)
    await say('Leyendo el correo')
    expect(details(await finished)).toEqual(['Leyendo el correo'])
  })

  it('resumes after Last-Event-ID: what happened while away arrives once and in order', async () => {
    const { app, say, orgId } = await newCompany()
    const first = await say('uno')
    await say('dos')
    await say('tres')
    const stream = await readStream(app as never, 3, { 'Last-Event-ID': String(first?.seq) })
    await say('cuatro')
    const events = await stream.finished
    expect(details(events)).toEqual(['dos', 'tres', 'cuatro'])
    expect(events.map(({ id }) => id)).toEqual(events.map(({ event }) => `${orgId}:${event.seq}`))
  })

  it('continues exactly where the snapshot ends', async () => {
    const { app, say } = await newCompany()
    await say('antes')
    const snapshot = OfficeSnapshot.parse(await (await app.request('/api/office/snapshot')).json())
    expect(snapshot.agents[0]).toMatchObject({ state: 'working', detail: 'antes' })
    await say('después')
    const stream = await readStream(app as never, 1, {}, `?after=${snapshot.seq}`)
    expect(details(await stream.finished)).toEqual(['después'])
  })

  it('does not leak to other companies', async () => {
    const [ours, theirs] = [await newCompany(), await newCompany()]
    const { finished } = await readStream(ours.app as never, 1)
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
  const save = (app: { request: typeof fetch }, body: unknown) =>
    app.request('/api/office/plan', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })

  it('saves a new version and refuses to overwrite someone else’s', async () => {
    const { app } = await newCompany()
    const saved = await save(app as never, { plan, baseVersion: 1, note: null })
    expect(PlanVersionInfo.parse(await saved.json())).toMatchObject({
      version: 2,
      savedBy: { label: 'Nuria' },
    })
    const late = await save(app as never, { plan, baseVersion: 1, note: null })
    expect(late.status).toBe(409)
    expect(ApiError.parse(await late.json()).error.code).toBe('conflict')
  })

  it('lets only one of two simultaneous saves win', async () => {
    const { app } = await newCompany()
    const request = { plan, baseVersion: 1, note: null }
    const results = await Promise.all([save(app as never, request), save(app as never, request)])
    expect(results.map((response) => response.status).sort()).toEqual([200, 409])
  })

  it('explains what is wrong with a plan that breaks the rules', async () => {
    const { app } = await newCompany()
    const [floor] = plan.floors
    const room = {
      id: 'a',
      name: 'A',
      kind: 'common',
      departmentId: null,
      rects: [{ x: 0, z: 0, w: 4, d: 4 }],
      floor: 'oak',
      source: 'manual',
    }
    const overlapping = {
      ...plan,
      floors: [{ ...floor, rooms: [room, { ...room, id: 'b', name: 'B' }] }],
    }
    const response = await save(app as never, { plan: overlapping, baseVersion: 1, note: null })
    expect(response.status).toBe(400)
    const { error } = ApiError.parse(await response.json())
    expect(error.issues?.[0]).toEqual({
      path: ['plan', 'floors', 0, 'rooms', 1, 'rects'],
      message: '«B» se solapa con «A»',
    })
  })

  it('needs permission to save', async () => {
    const { app } = await newCompany([])
    const response = await save(app as never, { plan, baseVersion: 1, note: null })
    expect(response.status).toBe(403)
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
    const { app, agentId } = await newCompany()
    const body = {
      plan: planWith(figure('agent', agentId), await stranger()),
      baseVersion: 1,
      note: null,
    }
    const response = await save(app as never, body)
    expect(response.status).toBe(400)
    const { error } = ApiError.parse(await response.json())
    expect(error.issues?.map((issue) => issue.path)).toEqual([
      ['plan', 'floors', 0, 'objects', 1, 'ref'],
    ])
  })

  it('keeps every version, and restoring one adds a new one', async () => {
    const { app, personId } = await newCompany()
    await save(app as never, {
      plan: planWith(figure('person', personId)),
      baseVersion: 1,
      note: 'Con Laura',
    })
    await save(app as never, { plan, baseVersion: 2, note: null })

    const restored = await app.request('/api/office/plan/versions/2/restore', { method: 'POST' })
    expect(PlanVersionInfo.parse(await restored.json())).toMatchObject({
      version: 4,
      note: 'Recuperada la versión 2',
    })
    const { versions } = endpoints.listPlanVersions.response.parse(
      await (await app.request('/api/office/plan/versions')).json(),
    )
    expect(versions.map((info) => info.version)).toEqual([4, 3, 2, 1])
    const second = PlanVersion.parse(
      await (await app.request('/api/office/plan/versions/2')).json(),
    )
    const { current } = endpoints.getPlan.response.parse(
      await (await app.request('/api/office/plan')).json(),
    )
    expect(current?.plan).toEqual(second.plan)
    expect((await app.request('/api/office/plan/versions/9')).status).toBe(404)
    expect(
      (await app.request('/api/office/plan/versions/9/restore', { method: 'POST' })).status,
    ).toBe(404)
  })

  it('restores an old version without the people who are gone', async () => {
    const { app, orgId, personId, agentId } = await newCompany()
    const both = planWith(figure('person', personId), figure('agent', agentId))
    await save(app as never, { plan: both, baseVersion: 1, note: null })
    await save(app as never, { plan, baseVersion: 2, note: null })
    await test.database.withOrg(orgId, (tx) => tx.delete(person).where(eq(person.id, personId)))

    const restored = await app.request('/api/office/plan/versions/2/restore', { method: 'POST' })
    expect(PlanVersionInfo.parse(await restored.json()).note).toBe(
      'Recuperada la versión 2, sin 1 elemento que ya no existe',
    )
    const current = await test.database.withOrg(orgId, readCurrentPlan)
    expect(current?.plan.floors[0]?.objects.map((object) => object.ref?.id)).toEqual([agentId])
  })

  it('takes someone off the floor when their record is deleted', async () => {
    const { app, orgId, personId } = await newCompany()
    const desk: PlacedObject = {
      ...figure('person', personId),
      id: 'mesa',
      piece: 'desk.straight-160',
      ref: null,
    }
    const body = { plan: planWith(desk, figure('person', personId)), baseVersion: 1, note: null }
    await save(app as never, body)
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
