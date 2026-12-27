import { type ChildProcess, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { brisaNorte } from '@office/testkit'
import { hashPassword } from 'better-auth/crypto'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { forgetOnTime } from '../../src/accounts/index.ts'
import { account, session, user } from '../../src/accounts/tables.ts'
import { seedCompany } from '../../src/seed/demo.ts'
import { DEMO_PASSWORD, seedDemoAccounts } from '../../src/seed/demo-accounts.ts'
import { DEV_ENTRY_PATH, openDevEntry } from '../../src/seed/dev-entry.ts'
import { openTestApp, type TestApp, WEB } from './app.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let test: TestDatabase
let app: TestApp
beforeAll(async () => {
  test = await createTestDatabase()
  app = await openTestApp(test)
  openDevEntry(app.app, { auth: app.auth, webOrigin: WEB })
  await seedCompany(test.config, test.database, brisaNorte)
  await seedDemoAccounts(test.config, test.accounts)
})
afterAll(async () => {
  await app?.close()
  await test?.destroy()
})

const running: ChildProcess[] = []
afterEach(async () => {
  for (const child of running.splice(0)) {
    if (child.exitCode !== null || child.signalCode !== null) continue
    child.kill()
    await once(child, 'exit')
  }
})

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  server.close()
  await once(server, 'close')
  if (!address || typeof address === 'string') throw new Error('No hay ningún puerto libre')
  return address.port
}

/** The real server, in its own process, on the test database. Ready when it says that it listens. */
async function start(env: Record<string, string>) {
  const port = await freePort()
  const child = spawn(process.execPath, ['src/main.ts'], {
    cwd: fileURLToPath(new URL('../../', import.meta.url)),
    env: {
      ...process.env,
      PARLIX_ROLE: 'api',
      PARLIX_DB_NAME: test.config.name,
      PARLIX_API_PORT: String(port),
      PARLIX_AUTH_SECRET: 'secreto-'.repeat(6),
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  running.push(child)
  let said = ''
  await new Promise<void>((resolve, reject) => {
    for (const output of [child.stdout, child.stderr]) {
      output.setEncoding('utf8').on('data', (text: string) => {
        said += text
        if (said.includes('API en ')) resolve()
      })
    }
    child.once('exit', (code) => reject(new Error(`Se ha parado con ${code}:\n${said}`)))
  })
  const get = (path: string, cookie = '') =>
    fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual', headers: { cookie } })
  return { get, said: () => said }
}

const cookieOf = ({ headers }: Response) =>
  headers
    .getSetCookie()
    .map((line) => line.split(';')[0])
    .join('; ')

describe('the server, started for real', () => {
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
    })
  })
})

describe('the sessions that are over', () => {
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
