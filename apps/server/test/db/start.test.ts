import { brisaNorte } from '@office/testkit'
import { hashPassword } from 'better-auth/crypto'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { forgetOnTime } from '../../src/accounts/index.ts'
import { account, session, user } from '../../src/accounts/tables.ts'
import { takeTurn } from '../../src/db/index.ts'
import { seedCompany } from '../../src/seed/demo.ts'
import { DEMO_PASSWORD, seedDemoAccounts } from '../../src/seed/demo-accounts.ts'
import { DEV_ENTRY_PATH, openDevEntry } from '../../src/seed/dev-entry.ts'
import { openTestApp, type TestApp, WEB } from './app.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { freePort, startProcess, stopProcesses } from './processes.ts'

let test: TestDatabase
let app: TestApp
beforeAll(async () => {
  test = await createTestDatabase({ flows: true })
  app = await openTestApp(test)
  openDevEntry(app.app, { auth: app.auth, webOrigin: WEB })
  await seedCompany(test.config, test.database, brisaNorte)
  await seedDemoAccounts(test.config, test.accounts)
})
afterAll(async () => {
  await app?.close()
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
      // Not even if this computer has a real one: nothing leaves from here.
      OPENROUTER_API_KEY: '',
      ...env,
    },
    ready,
  )
  const get = (path: string, cookie = '') =>
    fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual', headers: { cookie } })
  return { get, said: server.said, stop: server.stop }
}

const cookieOf = ({ headers }: Response) =>
  headers
    .getSetCookie()
    .map((line) => line.split(';')[0])
    .join('; ')

describe('the server, started for real', SLOW, () => {
  it('asks for a session and has no other way in', async () => {
    const server = await start({ PARLIX_DEV_ENTRY: '' })
    expect((await server.get('/api/session')).status).toBe(401)
    expect((await server.get(DEV_ENTRY_PATH)).status).toBe(404)
    expect(server.said()).not.toContain(DEV_ENTRY_PATH)
  })

  it('opens the door for development only when told to, and says so', async () => {
    const server = await start({ PARLIX_DEV_ENTRY: '1' })
    await expect.poll(server.said).toContain(DEV_ENTRY_PATH)
    const entered = await server.get(DEV_ENTRY_PATH)
    expect([entered.status, entered.headers.get('location')]).toEqual([302, '/'])
    const session = await (await server.get('/api/session', cookieOf(entered))).json()
    expect(session).toMatchObject({
      user: { name: 'Marta Quiroga' },
      organization: { id: brisaNorte.id },
      role: 'owner',
      models: 'simulated',
    })
  })

  it('tells everybody that the models are real when it has a key', async () => {
    const server = await start({ PARLIX_DEV_ENTRY: '1', OPENROUTER_API_KEY: 'sk-or-v1-de-prueba' })
    const cookie = cookieOf(await server.get(DEV_ENTRY_PATH))
    expect(await (await server.get('/api/session', cookie)).json()).toMatchObject({
      models: 'live',
    })
  })
})

describe('its two roles', SLOW, () => {
  const WORKING = 'Worker en marcha'
  const isTurnFree = async () => {
    const turn = await takeTurn(test.config)
    await turn?.release()
    return turn !== null
  }

  it('in two processes, one listens and the other one works', async () => {
    const api = await start({ PARLIX_ROLE: 'api' })
    expect((await api.get('/api/session')).status).toBe(401)
    expect(await isTurnFree()).toBe(true)
    const worker = await start({ PARLIX_ROLE: 'worker' }, WORKING)
    expect(await isTurnFree()).toBe(false)
    await expect(worker.get('/api/session')).rejects.toThrow('fetch failed')
    expect(api.said()).not.toContain(WORKING)
  })

  it('in one, it does both, and when it is told to stop it leaves nothing half way', async () => {
    const server = await start({ PARLIX_ROLE: 'all' }, WORKING, 'test/db/main-process.ts')
    expect((await server.get('/api/session')).status).toBe(401)
    expect(await isTurnFree()).toBe(false)
    expect(await server.stop()).toBe(0)
    expect(server.said()).toContain('Worker parado')
    expect(await isTurnFree()).toBe(true)
  })
})

it(
  'ends if something fails that nobody expected, and does not say with what data',
  SLOW,
  async () => {
    const server = await start(
      { PARLIX_ROLE: 'all' },
      'Worker en marcha',
      'test/db/main-process.ts',
    )
    expect(await server.stop('lo-que-solo-sabe-la-empresa')).toBe(1)
    expect(server.said()).toMatch(/nadie esperaba: Error\n {4}at .*main-process\.ts/)
    expect(server.said()).not.toContain('lo-que-solo-sabe-la-empresa')
  },
)

describe('the sessions that are over', SLOW, () => {
  /** One of somebody who was here a while ago and never signed out. */
  async function leaveOneBehind() {
    const { userId } = await app.signedIn()
    const over = { expiresAt: new Date(Date.now() - 1000) }
    await test.accounts.db.update(session).set(over).where(eq(session.userId, userId))
    return () => test.accounts.db.$count(session, eq(session.userId, userId))
  }

  it('are deleted as soon as the server starts', async () => {
    const left = await leaveOneBehind()
    await start({ PARLIX_DEV_ENTRY: '' })
    await expect.poll(left).toBe(0)
  })

  it('and from time to time while it is running, also after a failure, until it stops', async () => {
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
})

describe('the door for development', () => {
  const knock = ({
    host = '127.0.0.1:8787',
    from = '127.0.0.1' as string | null,
    headers = {},
  } = {}) =>
    app.app.request(
      `http://${host}${DEV_ENTRY_PATH}`,
      { headers },
      { incoming: { socket: { remoteAddress: from ?? undefined } } },
    )

  it('opens from this computer', async () => {
    for (const host of ['127.0.0.1:8787', 'localhost:8787']) {
      const response = await knock({ host, headers: { 'sec-fetch-site': 'none' } })
      expect(response.status, host).toBe(302)
      expect(response.headers.getSetCookie()[0]).toMatch(/HttpOnly/i)
    }
  })

  it.each([
    ['another computer', { from: '192.168.1.20' }],
    ['nobody knows where', { from: null }],
    ['a name that somebody has pointed here', { host: 'oficina.example:8787' }],
    ['a link or a picture in another site', { headers: { 'sec-fetch-site': 'cross-site' } }],
    ['another program of this computer', { headers: { 'sec-fetch-site': 'same-site' } }],
  ])('is not there for %s', async (_who, options) => {
    const response = await knock(options)
    expect(response.status).toBe(404)
    expect(response.headers.getSetCookie()).toEqual([])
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
