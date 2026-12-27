import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { serve } from '@hono/node-server'
import type { OfficePlan, PlacedObject } from '@office/contracts'
import { ApiError, endpoints, streamRoutes } from '@office/contracts/api'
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
/** They come before having signed in. */
const OPEN = ['signUp', 'sendConfirmation', 'signIn'].map(keyOfName)
/** For whoever has signed in, also without a company. */
const WITHOUT_COMPANY = ['createOrganization', 'switchOrganization'].map(keyOfName)
/** The only ones that admit more than the rest. */
const LARGER: Record<string, number> = { [keyOfName('savePlan')]: 4 * MB }

function keyOfName(name: string) {
  return keyOf(endpoints[name as keyof typeof endpoints])
}
function keyOf({ method, path }: { method: string; path: string }) {
  return `${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ':$1')}`
}
/** The routes that exist and read what they are sent. */
const readers = () => {
  const there = new Set(app.app.routes.map(keyOf))
  const described = [
    ...Object.values(endpoints).filter(({ body }) => body),
    ...streamRoutes.filter(({ method }) => method === 'post'),
  ]
  return described.map(keyOf).filter((key) => there.has(key))
}
const send = (browser: Browser, key: string, body: unknown, headers?: Record<string, string>) => {
  const [method = '', path = ''] = key.split(' ')
  return browser.request(method, path.replace(/:\w+/g, randomUUID()), body, headers)
}
async function eachReader<T>(act: (key: string) => Promise<T>) {
  const seen: Record<string, T> = {}
  for (const key of readers()) seen[key] = await act(key)
  return seen
}
const expected = <T>(of: (key: string) => T) =>
  Object.fromEntries(readers().map((key) => [key, of(key)]))

describe('whoever takes their time to send something', () => {
  const nothing = '{"nada":"de esto se entiende"}'

  it('is asked again who they are when it has all arrived', async () => {
    const { browser, userId } = company.owner
    const own = eq(session.userId, userId)
    const statuses = await eachReader(async (key) => {
      const rows = await test.accounts.db.select().from(session).where(own)
      const leave = () => test.accounts.db.delete(session).where(own)
      const { status } = await send(browser, key, inTwoHalves(nothing, leave))
      await leave()
      await test.accounts.db.insert(session).values(rows)
      return status
    })
    expect(statuses).toEqual(expected((key) => (OPEN.includes(key) ? 400 : 401)))
    expect(readers()).toContain('PUT /api/office/plan')
  })

  it('has to be still in the company by then', async () => {
    const { browser, userId } = company.owner
    const own = and(eq(member.userId, userId), eq(member.organizationId, company.orgId))
    const statuses = await eachReader(async (key) => {
      const rows = await test.accounts.db.select().from(member).where(own)
      const leave = () => test.accounts.db.delete(member).where(own)
      const { status } = await send(browser, key, inTwoHalves(nothing, leave))
      await leave()
      await test.accounts.db.insert(member).values(rows)
      return status
    })
    const anybody = [...OPEN, ...WITHOUT_COMPANY]
    expect(statuses).toEqual(expected((key) => (anybody.includes(key) ? 400 : 403)))
  })

  it.each([
    ['is removed', 'removeMember', undefined],
    ['no longer runs a department', 'updateMember', { role: 'employee' as const }],
  ] as const)('does not save the plan when meanwhile somebody %s', async (_what, change, to) => {
    const { owner, sales, join } = await app.company()
    const nuria = await join('manager', { manages: [sales] })
    const plan = planOf(sales)
    await owner.browser.call('savePlan', { body: { plan, baseVersion: null, note: null } })
    const [floor] = plan.floors
    floor?.objects.push(thing('nueva', 2))

    const params = { userId: nuria.userId }
    const takeAway = () =>
      owner.browser.call(change, {
        params,
        ...(to && { body: { ...to, managedDepartmentIds: [], personId: null } }),
      })
    const body = JSON.stringify({ plan, baseVersion: 1, note: null })
    const saved = await nuria.browser.request(
      'PUT',
      '/api/office/plan',
      inTwoHalves(body, takeAway),
    )
    expect([saved.status, saved.error?.code]).toEqual([403, 'forbidden'])
    const { data } = await owner.browser.call('listPlanVersions')
    expect(data.versions).toHaveLength(1)
  })
})

describe('whoever sends too much', () => {
  /** As much as somebody is willing to read. */
  function endless() {
    const chunk = new TextEncoder().encode('x'.repeat(64 * 1024))
    const taken = { bytes: 0 }
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          const next = taken.bytes === 0 ? new TextEncoder().encode('{"nada":"') : chunk
          taken.bytes += next.length
          controller.enqueue(next)
        },
      },
      { highWaterMark: 0 },
    )
    return { body, taken }
  }
  const tooMuch = (key: string) => LARGER[key] ?? MB

  it('is stopped at the limit of each route, whatever they say it takes', async () => {
    const answers = await eachReader(async (key) => {
      const { body, taken } = endless()
      const { status, error } = await send(company.owner.browser, key, body)
      expect(error?.message, key).toMatch(new RegExp(`${tooMuch(key) / MB} MB`))
      const over = taken.bytes - tooMuch(key)
      return [status, error?.code, over > 0 && over <= 128 * 1024]
    })
    expect(answers).toEqual(expected(() => [400, 'invalid', true]))
  })

  it('is not even read when they say it themselves', async () => {
    const answers = await eachReader(async (key) => {
      const { body, taken } = endless()
      const length = { 'content-length': String(tooMuch(key) + 1) }
      const { status, error } = await send(company.owner.browser, key, body, length)
      return [status, error?.code, taken.bytes]
    })
    expect(answers).toEqual(expected(() => [400, 'invalid', 0]))
  })

  it('has to have signed in before anything is read, except where nobody has yet', async () => {
    const answers = await eachReader(async (key) => {
      const { body, taken } = endless()
      const { status } = await send(app.browser(), key, body)
      return [status, taken.bytes > 0]
    })
    expect(answers).toEqual(expected((key) => (OPEN.includes(key) ? [400, true] : [401, false])))
  })

  it('can save a plan that is larger than anything else', async () => {
    const { owner, sales } = await app.company()
    const plan = planOf(sales)
    const [floor] = plan.floors
    for (let i = 0; i < 5000; i++) floor?.objects.push(thing(`${randomUUID()}-${i}`, i % 10))
    const body = { plan, baseVersion: null, note: null }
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
    const answers = await eachReader(async (key) => {
      const [method = '', path = ''] = key.split(' ')
      const text = `{"nada":{"dentro":["bien","mal${escaped}"]},"cla${escaped}ve":1}`
      const body = new Blob([text]).stream()
      const address = path.replace(/:\w+/g, randomUUID())
      const { status, error } = await company.owner.browser.request(method, address, body)
      return [status, error?.code, error?.issues?.map((issue) => issue.path)]
    })
    expect(answers).toEqual(expected(() => [400, 'invalid', [['nada', 'dentro', 1], []]]))
  })

  it('is refused in an address as well', async () => {
    for (const path of [
      '/api/office/plan/versions/%00',
      '/api/events?after=0&from=%00',
      '/api/events/stream?after=%00',
      '/api/invitations/%00/preview',
      '/api/auth/verify-email?token=%00',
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
