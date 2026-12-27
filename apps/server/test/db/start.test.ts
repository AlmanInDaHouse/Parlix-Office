import { randomUUID } from 'node:crypto'
import { brisaNorte } from '@office/testkit'
import { hashPassword } from 'better-auth/crypto'
import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { forgetOnTime } from '../../src/accounts/index.ts'
import { account, session, user } from '../../src/accounts/tables.ts'
import { takeTurn } from '../../src/db/index.ts'
import { startFlow } from '../../src/flows/index.ts'
import { composeMail, enqueueAccountMail } from '../../src/outbox/index.ts'
import { seedCompany } from '../../src/seed/demo.ts'
import { DEMO_PASSWORD, seedDemoAccounts } from '../../src/seed/demo-accounts.ts'
import { DEV_ENTRY_PATH } from '../../src/seed/dev-entry.ts'
import { openTestApp, type TestApp } from './app.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { mailsTo, newAddress, tidyUp } from './mailpit.ts'
import { freePort, startProcess, stopProcesses } from './processes.ts'
import { deaf } from './some-flows.ts'

let test: TestDatabase
let app: TestApp
beforeAll(async () => {
  test = await createTestDatabase({ flows: true })
  app = await openTestApp(test, { devEntry: true })
  await seedCompany(test.config, test.database, brisaNorte)
  await seedDemoAccounts(test.config, test.accounts)
})
afterAll(async () => {
  await app?.close()
  await tidyUp()
  await test?.destroy()
})

afterEach(stopProcesses)

/** For what starts a whole process, or two: when this computer is busy they take several times longer. */
const SLOW = { timeout: 60_000 }

/** The real server, in its own process, on the test database. */
async function start(env: Record<string, string>, ready = 'API en ', script = 'src/main.ts') {
  const port = await freePort()
  const server = await startProcess(
    script,
    {
      PARLIX_ROLE: 'api',
      PARLIX_DB_NAME: test.config.name,
      PARLIX_API_PORT: String(port),
      PARLIX_AUTH_SECRET: 'secreto-'.repeat(6),
      // The one of whoever develops is in .env.local, and no test may use it.
      OPENROUTER_API_KEY: '',
      ...env,
    },
    ready,
  )
  const get = (path: string, cookie = '') =>
    fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual', headers: { cookie } })
  return { ...server, get }
}

const cookieOf = ({ headers }: Response) =>
  headers
    .getSetCookie()
    .map((line) => line.split(';')[0])
    .join('; ')

/** A session of somebody who was here a while ago and never signed out. It gives how many are left. */
async function leaveOneBehind() {
  const { userId } = await app.signedIn()
  const over = { expiresAt: new Date(Date.now() - 1000) }
  await test.accounts.db.update(session).set(over).where(eq(session.userId, userId))
  return () => test.accounts.db.$count(session, eq(session.userId, userId))
}

describe('the server, started for real', SLOW, () => {
  const WORKING = 'Worker en marcha'
  const isTurnFree = async () => {
    const turn = await takeTurn(test.config)
    await turn?.release()
    return turn !== null
  }

  it('in two processes, one listens and the other one works', async () => {
    const left = await leaveOneBehind()
    const starting = start({ PARLIX_ROLE: 'worker' }, WORKING)
    const api = await start({ PARLIX_ROLE: 'api', PARLIX_DEV_ENTRY: '' })
    const worker = await starting
    expect(await isTurnFree()).toBe(false)
    await expect(worker.get('/api/session')).rejects.toThrow('fetch failed')
    const to = newAddress('arranque')
    const message = composeMail({ to, subject: 'Prueba', paragraphs: ['Hola.'], closing: 'Adiós.' })
    await enqueueAccountMail(test.accounts.db, to, message)
    await expect.poll(() => mailsTo(to), { timeout: 10_000 }).toHaveLength(1)

    // It asks for a session and has no other way in.
    expect((await api.get('/api/session')).status).toBe(401)
    expect((await api.get(DEV_ENTRY_PATH)).status).toBe(404)
    expect(api.said()).not.toContain(DEV_ENTRY_PATH)
    expect(api.said()).not.toMatch(/Worker/)
    await expect.poll(left).toBe(0)
  })

  it('in one, as when developing, it does both and opens the door that it was told to', async () => {
    const env = { PARLIX_ROLE: 'all', PARLIX_DEV_ENTRY: '1' }
    const server = await start(env, WORKING, 'test/db/main-process.ts')
    expect(server.said()).toContain(DEV_ENTRY_PATH)
    const entered = await server.get(DEV_ENTRY_PATH)
    expect([entered.status, entered.headers.get('location')]).toEqual([302, '/'])
    const session = await (await server.get('/api/session', cookieOf(entered))).json()
    expect(session).toMatchObject({
      user: { name: 'Marta Quiroga' },
      organization: { id: brisaNorte.id },
      role: 'owner',
      models: 'simulated',
    })

    // When it is told to stop it leaves nothing half way.
    expect(await isTurnFree()).toBe(false)
    expect(await server.stop()).toBe(0)
    expect(server.said()).toContain('Worker parado')
    expect(await isTurnFree()).toBe(true)
  })

  it('tells everybody that the models are real when it has a key', async () => {
    const server = await start({ PARLIX_DEV_ENTRY: '1', OPENROUTER_API_KEY: 'sk-or-v1-de-prueba' })
    const cookie = cookieOf(await server.get(DEV_ENTRY_PATH))
    expect(await (await server.get('/api/session', cookie)).json()).toMatchObject({
      models: 'live',
    })
  })

  it('ends if something fails that nobody expected, and does not say with what data', async () => {
    const server = await start({ PARLIX_ROLE: 'all' }, WORKING, 'test/db/main-process.ts')
    expect(await server.stop('lo-que-solo-sabe-la-empresa')).toBe(1)
    expect(server.said()).toMatch(/nadie esperaba: Error\n {4}at .*main-process\.ts/)
    expect(server.said()).not.toContain('lo-que-solo-sabe-la-empresa')
  })

  it('leaves broken the flow that ends it, or it would end every time that it starts', async () => {
    const id = randomUUID()
    const { rows } = await test.database.withOrg(brisaNorte.id, async (tx) => {
      await startFlow(tx, deaf, id)
      return tx.execute(sql`SELECT count(*)::int AS open FROM flow WHERE state = 'waiting'`)
    })
    expect(rows).toEqual([{ open: 1 }])
    const server = await start({ PARLIX_ROLE: 'worker' }, WORKING, 'test/db/main-process.ts')
    expect(await server.ended()).toBe(1)
    expect(server.said()).toContain('nadie esperaba: Error (code ECONNREFUSED)')
    expect(server.said()).toContain(`test.deaf (${id})\nEse flujo se queda roto`)
    const left = await test.database.withOrg(brisaNorte.id, (tx) =>
      tx.execute(sql`SELECT state, (SELECT count(*)::int FROM flow_step) AS steps FROM flow`),
    )
    expect(left.rows).toEqual([{ state: 'broken', steps: 0 }])
  })
})

it('forgets the sessions that are over from time to time, also after a failure, until it stops', async () => {
  const { db } = test.accounts
  let failures = 1
  const flaky = {
    execute: (query: Parameters<typeof db.execute>[0]) => {
      if (failures-- > 0) throw new Error('la base de datos no contesta')
      return db.execute(query)
    },
  }
  const stop = forgetOnTime({ db: flaky as typeof db }, 20)
  try {
    for (let i = 0; i < 2; i++) await expect.poll(await leaveOneBehind()).toBe(0)
  } finally {
    stop()
  }
  const left = await leaveOneBehind()
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(await left()).toBe(1)
})

describe('the door for development', () => {
  const knock = ({
    host = '127.0.0.1:8787',
    from = '127.0.0.1' as string | null,
    headers = {},
  } = {}) =>
    app.send(
      `http://${host}${DEV_ENTRY_PATH}`,
      { headers },
      { incoming: { socket: { remoteAddress: from ?? undefined } } },
    )

  it('opens from this computer', async () => {
    for (const [host, headers] of [
      ['127.0.0.1:8787', {}],
      ['localhost:8787', { 'x-forwarded-for': '::1' }],
    ] as const) {
      const response = await knock({ host, headers: { ...headers, 'sec-fetch-site': 'none' } })
      expect(response.status, host).toBe(302)
      expect(response.headers.getSetCookie()[0]).toMatch(/HttpOnly/i)
    }
  })

  it.each([
    ['another computer', { from: '192.168.1.20' }],
    ['another computer, through our web', { headers: { 'x-forwarded-for': '192.168.1.20' } }],
    ['one that says it is this', { headers: { 'x-forwarded-for': '127.0.0.1, 192.168.1.20' } }],
    ['nobody knows where', { from: null }],
    ['a name that somebody has pointed here', { host: 'oficina.example:8787' }],
    ['a link or a picture in another site', { headers: { 'sec-fetch-site': 'cross-site' } }],
    ['another program of this computer', { headers: { 'sec-fetch-site': 'same-site' } }],
  ])('is not there for %s', async (_who, options) => {
    const response = await knock(options)
    expect(response.status).toBe(404)
    expect(response.headers.getSetCookie()).toEqual([])
  })

  it('is all that changes when it is open, and whoever starts the server adds nothing else', async () => {
    const closed = await openTestApp(test)
    try {
      const paths = ({ app }: TestApp) => app.routes.map(({ method, path }) => `${method} ${path}`)
      expect(paths(app)).toEqual([...paths(closed), `GET ${DEV_ENTRY_PATH}`])
      // A list of them, which is what the attacks go over, and nothing to add one with.
      expect(Object.keys(app.app).sort()).toEqual(['fetch', 'routes'])
    } finally {
      await closed.close()
    }
  })

  it('opens nothing that the example password does not open', async () => {
    const [marta] = await test.accounts.db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, 'marta.quiroga@brisanorte.example'))
    const change = async (password: string) =>
      test.accounts.db
        .update(account)
        .set({ password: await hashPassword(password) })
        .where(eq(account.userId, marta?.id ?? ''))
    await change('la-ha-cambiado-ella')
    try {
      const response = await knock()
      expect(response.status).toBe(404)
      expect(response.headers.getSetCookie()).toEqual([])
      expect(await response.text()).toContain('demo:seed')
    } finally {
      await change(DEMO_PASSWORD)
    }
  })
})
