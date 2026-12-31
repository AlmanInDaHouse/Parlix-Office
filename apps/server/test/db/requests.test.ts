import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { serve } from '@hono/node-server'
import type { OfficePlan, PlacedObject } from '@office/contracts'
import {
  type Access,
  ApiError,
  DOCUMENT_MAX_BYTES,
  endpoints,
  inOrganization,
  ORGANIZATION_HEADER,
  streamRoutes,
} from '@office/contracts/api'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { member, session } from '../../src/accounts/tables.ts'
import {
  type Browser,
  inTwoHalves,
  openTestApp,
  type TestApp,
  type TestCompany,
  WEB,
} from './app.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

// What every route does before its own work. It goes over all the ones that read what they are sent,
// so whoever adds one gets it attacked here too, without writing anything.

let test: TestDatabase
let app: TestApp
let company: TestCompany
beforeAll(async () => {
  test = await createTestDatabase()
  app = await openTestApp(test)
  company = await app.company()
})
afterAll(async () => {
  await app?.close()
  await test?.destroy()
})

const MB = 1024 * 1024
/** The only ones that admit more than the rest. Of a file, what it takes up before being sent. */
const LARGER: Record<string, number> = {
  [keyOf(endpoints.savePlan)]: 4 * MB,
  [keyOf(endpoints.uploadDocument)]: DOCUMENT_MAX_BYTES,
}

function keyOf({ method, path }: { method: string; path: string }) {
  return `${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ':$1')}`
}
interface Reader {
  key: string
  access: Access
  /** What does not answer in JSON takes the company in the address. */
  inAddress: boolean
}
/** The routes that exist and read what they are sent. */
const readers = () => {
  const there = new Set(app.app.routes.map(keyOf))
  return [
    ...Object.values(endpoints)
      .filter(({ body }) => body)
      .map((route): Reader => ({ key: keyOf(route), access: route.access, inAddress: false })),
    ...streamRoutes
      .filter(({ method }) => method === 'post')
      .map((route): Reader => ({ key: keyOf(route), access: 'company', inAddress: true })),
  ].filter(({ key }) => there.has(key))
}
const send = (
  browser: Browser,
  { key, inAddress }: Reader,
  body: unknown,
  headers: Record<string, string> = {},
) => {
  const [method = '', route = ''] = key.split(' ')
  const path = route.replace(/:\w+/g, randomUUID())
  return inAddress
    ? browser.request(method, inOrganization(path, company.orgId), body, headers)
    : browser.request(method, path, body, { [ORGANIZATION_HEADER]: company.orgId, ...headers })
}
async function eachReader<T>(act: (reader: Reader) => Promise<T>) {
  const seen: Record<string, T> = {}
  for (const reader of readers()) seen[reader.key] = await act(reader)
  return seen
}
const expected = <T>(of: (reader: Reader) => T) =>
  Object.fromEntries(readers().map((reader) => [reader.key, of(reader)]))

describe('whoever takes their time to send something', () => {
  const nothing = '{"nada":"de esto se entiende"}'

  it('is asked again who they are when it has all arrived', async () => {
    const { browser, userId } = company.owner
    const own = eq(session.userId, userId)
    const answers = await eachReader(async (reader) => {
      const rows = await test.accounts.db.select().from(session).where(own)
      const leave = () => test.accounts.db.delete(session).where(own)
      const { status, error } = await send(browser, reader, inTwoHalves(nothing, leave))
      await leave()
      await test.accounts.db.insert(session).values(rows)
      return [status, error?.code]
    })
    expect(answers).toEqual(
      expected(({ access }) => (access === 'anyone' ? [400, 'invalid'] : [401, 'unauthenticated'])),
    )
    expect(readers().map(({ key }) => key)).toContain('PUT /api/office/plan')
  })

  it('has to be still in the company by then', async () => {
    const { browser, userId } = company.owner
    const own = and(eq(member.userId, userId), eq(member.organizationId, company.orgId))
    const answers = await eachReader(async (reader) => {
      const rows = await test.accounts.db.select().from(member).where(own)
      const leave = () => test.accounts.db.delete(member).where(own)
      const { status, error } = await send(browser, reader, inTwoHalves(nothing, leave))
      await leave()
      await test.accounts.db.insert(member).values(rows)
      return [status, error?.code]
    })
    expect(answers).toEqual(
      expected(({ access }) => (access === 'company' ? [403, 'not_member'] : [400, 'invalid'])),
    )
  })

  /** What leaves somebody without the right to change the plan. The owner does it in another window. */
  const losses: [
    string,
    (owner: Browser, userId: string) => Promise<{ status: number }>,
    string,
  ][] = [
    [
      'is removed',
      (owner, userId) => owner.call('removeMember', { params: { userId } }),
      'not_member',
    ],
    [
      'no longer runs a department',
      (owner, userId) =>
        owner.call('updateMember', {
          params: { userId },
          body: { role: 'employee', managedDepartmentIds: [], personId: null },
        }),
      'forbidden',
    ],
  ]
  /** A company with its plan, and somebody who runs a department and has something to change in it. */
  async function halfWay() {
    const company = await app.company()
    const { owner, sales, join } = company
    const nuria = await join('manager', { manages: [sales] })
    const plan = planOf(sales)
    await owner.browser.call('savePlan', { body: { plan, baseVersion: null, note: null } })
    plan.floors[0]?.objects.push(thing('nueva', 2))
    return { ...company, nuria, plan }
  }

  it.each(losses)(
    'does not save the plan when meanwhile somebody %s',
    async (_what, takeAway, code) => {
      const { orgId, owner, nuria, plan } = await halfWay()

      const text = JSON.stringify({ plan, baseVersion: 1, note: null })
      const { status, error } = await nuria.browser.request(
        'PUT',
        endpoints.savePlan.path,
        inTwoHalves(text, () => takeAway(owner.browser, nuria.userId)),
        { [ORGANIZATION_HEADER]: orgId },
      )
      expect([status, error?.code]).toEqual([403, code])
      const { data } = await owner.browser.call('listPlanVersions')
      expect(data.versions).toHaveLength(1)
    },
  )

  it.each(losses)(
    'nor when they had sent it all and were waiting for others to save: somebody %s',
    async (_what, takeAway, code) => {
      const { orgId, owner, nuria, plan } = await halfWay()
      const admin = await test.connect('admin')
      await admin.query("SELECT pg_advisory_lock(hashtext('floor_plan'), hashtext($1))", [orgId])
      const body = { plan, baseVersion: 1, note: null }
      const asked = [
        nuria.browser.call('savePlan', { body }),
        nuria.browser.call('savePlan', { body }),
        nuria.browser.call('restorePlanVersion', { params: { version: 1 } }),
      ]
      const waiting = async () =>
        (
          await admin.query(`
            SELECT FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`)
        ).rowCount
      await expect.poll(waiting).toBe(asked.length)
      expect((await takeAway(owner.browser, nuria.userId)).status).toBe(200)
      await admin.query('SELECT pg_advisory_unlock_all()')

      const answers = (await Promise.all(asked)).map(({ status, error }) => [status, error?.code])
      expect(answers).toEqual(asked.map(() => [403, code]))
      const { data } = await owner.browser.call('listPlanVersions')
      expect(data.versions).toHaveLength(1)
    },
  )
})

describe('whoever sends too much', () => {
  /** As much as it is told, handed over as fast as it is read. */
  function flood(total = 12 * MB) {
    const sent = { bytes: 0, hasEnded: false }
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (sent.bytes >= total) {
            sent.hasEnded = true
            return controller.close()
          }
          const isFirst = sent.bytes === 0
          const next = isFirst
            ? new TextEncoder().encode('{"nada":"')
            : new Uint8Array(65_536).fill(120)
          sent.bytes += next.length
          controller.enqueue(next)
        },
      },
      { highWaterMark: 0 },
    )
    return { body, sent }
  }
  const tooMuch = ({ key }: Reader) => LARGER[key] ?? MB
  /** Ways to say how much is coming: nothing at all, or the truth. */
  const lengths = [{}, { 'content-length': String(12 * MB) }] as Record<string, string>[]

  it.each(lengths)('is told so, with the limit of each route: %j', async (length) => {
    const answers = await eachReader(async (reader) => {
      const { status, error } = await send(company.owner.browser, reader, flood().body, length)
      return [status, error?.code, error?.message.includes(`${tooMuch(reader) / MB} MB`)]
    })
    expect(answers).toEqual(expected(() => [400, 'invalid', true]))
  })

  it('is answered once it has sent it all: a browser does not listen before that', async () => {
    for (const browser of [company.owner.browser, app.browser()]) {
      for (const length of lengths) {
        const answers = await eachReader(async (reader) => {
          const { body, sent } = flood()
          await send(browser, reader, body, length)
          return sent.hasEnded
        })
        expect(answers).toEqual(expected(() => true))
      }
    }
    // Also where nobody reads it, because it comes from another site or goes nowhere.
    for (const [path, headers] of [
      [endpoints.savePlan.path, { origin: 'http://otra.example' }],
      ['/api/nada', {}],
    ] as const) {
      const { body, sent } = flood()
      const { status } = await company.owner.browser.request('PUT', path, body, headers)
      expect([status >= 400, sent.hasEnded], path).toEqual([true, true])
    }
  })

  it('does not take up memory meanwhile, whoever they are', async () => {
    const collect = garbageCollector()
    for (const browser of [company.owner.browser, app.browser()]) {
      for (const length of lengths) {
        collect()
        const before = process.memoryUsage().arrayBuffers
        let most = 0
        const { body } = flood(48 * MB)
        const watched = body.pipeThrough(
          new TransformStream<Uint8Array, Uint8Array>({
            async transform(chunk, controller) {
              controller.enqueue(chunk)
              passed += chunk.length
              if (passed < 8 * MB) return
              passed = 0
              await new Promise(setImmediate)
              collect()
              most = Math.max(most, process.memoryUsage().arrayBuffers - before)
            },
          }),
        )
        let passed = 0
        await browser.request('PUT', endpoints.savePlan.path, watched, {
          [ORGANIZATION_HEADER]: company.orgId,
          ...length,
        })
        expect(most / MB).toBeLessThan(24)
      }
    }
  })

  it('is not listened to for ever', async () => {
    const { body, sent } = flood(1024 * MB)
    const { status } = await app.browser().request('PUT', endpoints.savePlan.path, body)
    expect([status, sent.hasEnded]).toEqual([401, false])
    expect(sent.bytes / MB).toBeLessThan(65)
  })

  it('is refused as well when it is little, but nested without end', async () => {
    const depth = 200_000
    const nested = `{"nada":${'['.repeat(depth)}${']'.repeat(depth)}}`
    const answers = await eachReader(async (reader) => {
      const { status, error } = await send(
        company.owner.browser,
        reader,
        new Blob([nested]).stream(),
      )
      return [status, error?.code, error?.message]
    })
    expect(answers).toEqual(expected(() => [400, 'invalid', 'La petición no se entiende.']))
  })

  it('can save a plan that is larger than anything else', async () => {
    const { owner, sales } = await app.company()
    const plan = planOf(sales)
    const floors = [1, 2].flatMap((level) =>
      plan.floors.map((floor) => ({
        ...floor,
        id: `planta-${level}`,
        level,
        rooms: level === 1 ? floor.rooms : [],
        objects: Array.from({ length: 4000 }, (_, i) => ({
          ...thing(`${randomUUID()}-${i}`, i % 10),
          roomId: null,
        })),
      })),
    )
    const body = { plan: { ...plan, floors }, baseVersion: null, note: null }
    expect(JSON.stringify(body).length).toBeGreaterThan(MB)
    expect((await owner.browser.call('savePlan', { body })).status).toBe(200)
  })

  it('gets the answer through a real connection, whether they say the length or not', async () => {
    const server = serve({ fetch: app.app.fetch, port: 0, hostname: '127.0.0.1' })
    await once(server, 'listening')
    try {
      const { port } = server.address() as AddressInfo
      const text = JSON.stringify({ email: 'ana@prueba.example', password: 'x'.repeat(40 * MB) })
      for (const body of [text, new Blob([text]).stream()]) {
        const response = await fetch(`http://127.0.0.1:${port}${endpoints.signIn.path}`, {
          method: 'POST',
          headers: { origin: WEB, 'content-type': 'application/json' },
          body,
          ...(typeof body !== 'string' && { duplex: 'half' }),
        } as RequestInit)
        const { error } = ApiError.parse(await response.json())
        expect([response.status, error.code]).toEqual([400, 'invalid'])
        expect(error.message).toContain('1 MB')
      }
    } finally {
      if ('closeAllConnections' in server) server.closeAllConnections()
      server.close()
    }
  })
})

describe('a character that the database cannot keep', () => {
  it.each([
    ['the character zero', '\\u0000'],
    ['half a character', '\\ud83d'],
  ])('is refused in every route, and it says where: %s', async (_what, escaped) => {
    const answers = await eachReader(async (reader) => {
      const text = `{"nada":{"dentro":["bien","mal${escaped}"]},"cla${escaped}ve":1}`
      const { status, error } = await send(company.owner.browser, reader, new Blob([text]).stream())
      return [status, error?.code, error?.issues?.map((issue) => issue.path)]
    })
    // A name that cannot be written is pointed at from the place where it is.
    expect(answers).toEqual(expected(() => [400, 'invalid', [['nada', 'dentro', 1], []]]))
  })

  it('is refused in an address as well', async () => {
    for (const path of [
      '/api/office/plan/versions/%00',
      '/api/events?after=0&from=%00',
      '/api/events/stream?after=%00',
      '/api/invitations/%00/preview',
      '/api/session?nada=%00',
      '/api/nada/%00',
    ]) {
      const { status, error } = await company.owner.browser.request('GET', path)
      expect([status, error?.code], path).toEqual([400, 'invalid'])
    }
  })

  it('does not get in the way of what only looks like it', async () => {
    const { browser } = await app.signedIn()
    const name = 'C:\\u0000 y 😀'
    const body = new Blob(['{"name":"C:\\\\u0000 y \\ud83d\\ude00"}']).stream()
    const { status, data } = await browser.request('POST', '/api/organizations', body)
    expect(status).toBe(200)
    expect(data).toMatchObject({ organization: { name } })
  })
})

/** Node keeps it to itself unless it is told otherwise when it starts, or like this. */
function garbageCollector() {
  setFlagsFromString('--expose-gc')
  return runInNewContext('gc') as () => void
}

const thing = (id: string, x: number): PlacedObject => ({
  source: 'manual',
  id: id.slice(0, 60),
  piece: 'plant.ficus',
  position: { x, z: 2 },
  rotation: 0,
  elevationMeters: 0,
  color: null,
  roomId: 'sala',
  ref: null,
})
const planOf = (departmentId: string): OfficePlan => ({
  schema: 'office-plan/1',
  tileMeters: 0.5,
  name: 'Oficina',
  floors: [
    {
      id: 'baja',
      name: 'Planta baja',
      level: 0,
      heightMeters: 3,
      rooms: [
        {
          source: 'manual',
          id: 'sala',
          name: 'Ventas',
          kind: 'department',
          departmentId,
          rects: [{ x: 0, z: 0, w: 10, d: 10 }],
          floor: 'oak',
        },
      ],
      walls: [],
      objects: [],
    },
  ],
})
