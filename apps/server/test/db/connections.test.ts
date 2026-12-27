import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import type pg from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { openAccounts } from '../../src/db/accounts.ts'
import { openClient } from '../../src/db/client.ts'
import {
  askPostgres,
  ensureOrganization,
  isOutage,
  openDatabase,
  openFlowsPool,
  openOutside,
  takeTurn,
} from '../../src/db/index.ts'
import { THE_LISTENER } from './bench.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { openProxy } from './proxy.ts'

let test: TestDatabase
let admin: pg.Client
let proxy: Awaited<ReturnType<typeof openProxy>>
/** The same database, with a network in between that can be spoilt. */
let far: TestDatabase['config']
beforeAll(async () => {
  test = await createTestDatabase({ flows: true })
  admin = await test.connect('admin')
})
beforeEach(async () => {
  proxy = await openProxy(test.config)
  far = { ...test.config, port: proxy.port }
})
afterEach(() => proxy.close())
afterAll(() => test?.destroy())

const cut = async (which: string) => {
  const query = `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
    WHERE starts_with(datname, $1) AND pid <> pg_backend_pid() AND ${which}`
  return (await admin.query(query, [test.config.name])).rowCount
}
/** Takes the turn, or fails if somebody has it. */
async function mustTake(config: TestDatabase['config'], checkEveryMs?: number) {
  const turn = await takeTurn(config, { checkEveryMs })
  if (!turn) throw new Error('El turno tendría que estar libre')
  return turn
}

describe('the turn', () => {
  it('is for one at a time, and free again as soon as it is released', async () => {
    const turn = await mustTake(test.config, 50)
    expect(await takeTurn(test.config)).toBeNull()
    await turn.check()
    // Letting it go is not losing it, neither then, although it is asking for it, nor later.
    const checking = turn.check()
    await turn.release()
    await (await mustTake(test.config)).release()
    await checking
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(turn.lost.aborted).toBe(false)
  })

  it('is lost when its connection is cut', async () => {
    const turn = await mustTake(test.config)
    expect(await cut("query LIKE '%hashtext(''parlix-office:worker'')%'")).toBe(1)
    await expect.poll(() => turn.lost.aborted).toBe(true)
    await turn.release()
  })

  it('is lost too when nobody answers there, although nobody has said so', async () => {
    const turn = await mustTake(far, 200)
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(turn.lost.aborted).toBe(false)
    expect(proxy.kill('pg_try_advisory_lock')).toBe(1)
    // By now it belongs to somebody else.
    const next = await mustTake(test.config)
    await expect.poll(() => turn.lost.aborted, { timeout: 5000 }).toBe(true)
    // There is nobody to say goodbye to, and it does not wait for them.
    await turn.release()
    await next.release()
  })

  it('is not lost because this process has been busy with something else', async () => {
    const turn = await mustTake(test.config, 300)
    // From one of these, Node looks at which times are over before reading what has come.
    await new Promise((resolve) => setImmediate(resolve))
    const checking = turn.check()
    // When it looks up its time is over, and the answer has been there for a while.
    const until = Date.now() + 500
    while (Date.now() < until);
    await checking
    expect(turn.lost.aborted).toBe(false)
    await turn.release()
  })
})

describe('whoever listens', () => {
  it('leaves nothing open if it is told to stop while it is coming back', async () => {
    const database = openDatabase(far)
    const stop = await database.listen('work', { onNotice() {}, onReconnect() {} })
    const waiting = proxy.hold()
    expect(await cut(THE_LISTENER)).toBe(1)
    await expect.poll(waiting, { timeout: 5000 }).toBe(1)
    await stop()
    proxy.letGo()
    await expect.poll(proxy.open, { timeout: 5000 }).toBe(0)
    await database.close()
  })

  it('says why it hears nobody, every few minutes, and comes back as soon as it can', async () => {
    const complaints = vi.spyOn(console, 'error').mockImplementation(() => {})
    const onReconnect = vi.fn()
    const database = openDatabase(test.config)
    await database.listen('work', { onNotice() {}, onReconnect })
    const itsRoom = `ALTER DATABASE "${test.config.name}" CONNECTION LIMIT`
    vi.useFakeTimers({ toFake: ['performance'] })
    try {
      await admin.query(`${itsRoom} 0`)
      expect(await cut(THE_LISTENER)).toBe(1)
      for (const times of [1, 2]) {
        await wait(1100)
        expect(complaints).toHaveBeenCalledTimes(times - 1)
        vi.advanceTimersByTime(5 * 60_000)
        await expect.poll(() => complaints.mock.calls.length).toBe(times)
        expect(complaints.mock.lastCall?.[0]).toMatch(/avisos.*53300/s)
      }
      expect(onReconnect).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
      complaints.mockRestore()
      await admin.query(`${itsRoom} -1`)
    }
    await expect.poll(() => onReconnect.mock.calls.length).toBe(1)
    await database.close()
  })
})

describe('the ones that DBOS gets', () => {
  // Vitest fails if an error is left without an owner, which is what would kill the server.
  it('can be closed just when they go from one to another, which is when nobody is looking', async () => {
    const { pool } = openFlowsPool(far)
    const ask = (what: string) =>
      Promise.all(
        Array.from({ length: pool.options.max }, () => pool.query(`SELECT '${what}' AS what`)),
      )
    try {
      await ask('hello')
      expect(proxy.dismiss('hello')).toBe(pool.options.max)
      const first = ask('first')
      // This is how DBOS asks for one, and it listens to it as soon as it has it.
      const next = Array.from({ length: pool.options.max }, async () => {
        const client = await pool.connect()
        client.on('error', () => {})
        const asking = askPostgres(() => client.query('SELECT 1'))
        await asking.finally(() => client.release())
      })
      const failing = Promise.allSettled(next)
      expect((await first)[0]?.rows).toEqual([{ what: 'first' }])
      for (const { status, ...result } of await failing) {
        expect(status === 'fulfilled' || ('reason' in result && isOutage(result.reason))).toBe(true)
      }
      await ask('afterwards')
    } finally {
      await pool.end()
    }
  })

  it('stop waiting for whoever does not answer as soon as they are cut', async () => {
    const { pool, cut: cutThem } = openFlowsPool(far)
    try {
      await pool.query("SELECT 'hello'")
      expect(proxy.kill('hello')).toBe(1)
      const asking = askPostgres(() => pool.query('SELECT 1'))
      const failing = expect(asking).rejects.toSatisfy(isOutage)
      cutThem()
      await failing
      await pool.query('SELECT 1')
    } finally {
      await pool.end()
    }
  })
})

describe('a connection of its own', () => {
  it('says that it is an outage when there is nobody there, before and after it opens', async () => {
    const client = await openClient(far, 'app')
    const answer = client.query('SELECT pg_sleep(60)')
    const failing = expect(answer).rejects.toSatisfy(isOutage)
    await expect.poll(() => cut("query LIKE '%pg_sleep(60)'")).toBe(1)
    await failing
    await expect(client.query('SELECT 1')).rejects.toSatisfy(isOutage)
    await client.close()
    await proxy.close()
    await expect(openClient(far, 'app')).rejects.toSatisfy(isOutage)
    proxy = await openProxy(test.config)
  })

  it('closes although there is nobody there any more to say goodbye to', async () => {
    const client = await openClient(far, 'app')
    await client.query("SELECT 'hello'")
    expect(proxy.kill('hello')).toBe(1)
    await client.close()
  })
})

describe('a transaction that cannot even begin, because its connection has just been cut', () => {
  const nothing = async () => {}
  type Way = (config: typeof far) => { begin(): Promise<void>; close(): Promise<void> }
  const ofACompany: Way = (config) => {
    const { withOrg, close } = openDatabase(config)
    return { begin: () => withOrg(randomUUID(), nothing), close }
  }
  const ofTheAccounts: Way = (config) => {
    const { db, close } = openAccounts(config)
    return { begin: () => db.transaction(nothing), close }
  }
  const ofTheWorker: Way = (config) => {
    const { transaction, close } = openOutside(config)
    return { begin: () => transaction(nothing), close }
  }

  it.each([
    ['of a company', ofACompany],
    ['of the accounts', ofTheAccounts],
    ['of the worker', ofTheWorker],
  ])('%s: gives it back, so there is always one for whoever comes next', async (_whose, open) => {
    const { begin, close } = open(far)
    // More times than connections any of them may have.
    for (let i = 0; i < 12; i++) {
      await begin()
      expect(proxy.kill('')).toBe(1)
      const failing = begin()
      await expect.poll(() => proxy.unheard('begin'), { interval: 5 }).toBe(1)
      proxy.bury()
      await expect(failing).rejects.toSatisfy(isOutage)
    }
    await close()
  })
})

describe('what the worker sees outside of any company', () => {
  it('is which ones there are and the mail of the accounts, and nothing else', async () => {
    const ids = [randomUUID(), randomUUID(), randomUUID()]
    for (const id of ids) await ensureOrganization(test.config, { id, name: id, slug: id })
    // It asks with its own role, and not with that of the accounts, which can do much more.
    await admin.query('REVOKE SELECT ON auth.organization FROM parlix_auth')
    const outside = openOutside(test.config)
    expect((await outside.listCompanies()).toSorted()).toEqual(ids.toSorted())
    await outside.close()
    await admin.query('GRANT SELECT ON auth.organization TO parlix_auth')

    const { rows } = await admin.query<{ column: string; can: string }>(`
      SELECT format('%s.%s', c.relname, a.attname) AS "column",
        string_agg(p.name, ' ' ORDER BY p.name) AS can
      FROM pg_class c
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) AS p(name)
      WHERE c.relkind IN ('r', 'p', 'v', 'm')
        AND c.relnamespace IN ('public'::regnamespace, 'app'::regnamespace, 'auth'::regnamespace)
        AND has_column_privilege('parlix_worker', c.oid, a.attnum, p.name)
      GROUP BY 1`)
    expect(Object.fromEntries(rows.map(({ column, can }) => [column, can]))).toEqual({
      'organization.id': 'SELECT',
      'outbox.id': 'SELECT',
      'outbox.message': 'SELECT',
      'outbox.created_at': 'SELECT',
      'outbox.status': 'SELECT UPDATE',
      'outbox.attempts': 'SELECT UPDATE',
      'outbox.not_before': 'SELECT UPDATE',
      'outbox.attempted_at': 'SELECT UPDATE',
      'outbox.detail': 'UPDATE',
      'outbox.sent_at': 'UPDATE',
    })
    const others = await admin.query(`
      SELECT c.relname FROM pg_class c
      CROSS JOIN unnest(ARRAY['DELETE', 'TRUNCATE', 'TRIGGER']) AS p(name)
      WHERE c.relkind IN ('r', 'p', 'v', 'm') AND c.relnamespace <> 'pg_catalog'::regnamespace
        AND has_table_privilege('parlix_worker', c.oid, p.name)`)
    expect(others.rows).toEqual([])
    const worker = await test.connect('worker')
    for (const query of [
      'SELECT name FROM auth.organization',
      'SELECT id FROM public.outbox',
      'SELECT idempotency_key FROM auth.outbox',
      'DELETE FROM auth.outbox',
      'SELECT id FROM public.flow',
      'SET ROLE parlix_app',
      'SET ROLE parlix_auth',
      'CREATE TABLE public.mine ()',
    ]) {
      await expect(worker.query(query), query).rejects.toMatchObject({ code: '42501' })
    }
  })
})
