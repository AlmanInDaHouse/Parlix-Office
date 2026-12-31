import { setTimeout as wait } from 'node:timers/promises'
import type pg from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import {
  type Database,
  flowsDatabase,
  type Outside,
  openDatabase,
  openOutside,
} from '../../src/db/index.ts'
import { composeMail, enqueueAccountMail } from '../../src/outbox/index.ts'
import { createSimulatedMail } from '../../src/ports/simulated-mail.ts'
import type { WorkerOptions } from '../../src/worker/index.ts'
import { ASKS_FOR_THE_TURN, openBench, THE_TURN } from './bench.ts'
import type { TestDatabase } from './harness.ts'
import { openProxy } from './proxy.ts'
import { saves, waits } from './some-flows.ts'

const bench = openBench([saves, waits])
const { start, wake, notes, count, inDbos, timesOnceOver } = bench
let test: TestDatabase
let admin: pg.Client
let dbos: pg.Client
let proxy: Awaited<ReturnType<typeof openProxy>>
let database: Database
let outside: Outside
const complaints = vi.spyOn(console, 'error')
const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {})
const warned = () => warnings.mock.calls.flat().join('\n')

beforeAll(async () => {
  ;({ test, admin, dbos } = await bench.open())
})
beforeEach(async () => {
  warnings.mockClear()
  proxy = await openProxy(test.config)
})
afterEach(async () => {
  await bench.rest()
  await Promise.all([database.close(), outside.close()])
  await proxy.close()
})
afterAll(() => bench.close())

/** A worker with a network between it and Postgres. */
async function work(options: Partial<WorkerOptions> = {}) {
  const config = { ...test.config, port: proxy.port }
  database = openDatabase(config)
  outside = openOutside(config)
  await bench.work({ config, database, outside, ...options })
}

it('gives DBOS its connections, because those that it opens can kill the process', async () => {
  await work()
  await start(saves, 'with ours')
  expect(await timesOnceOver(saves, 'with ours')).toBe(1)
  const { rows } = await admin.query(
    `SELECT DISTINCT application_name AS name FROM pg_stat_activity
     WHERE datname = $1 AND backend_type = 'client backend'`,
    [flowsDatabase(test.config)],
  )
  expect(rows).toEqual([{ name: 'parlix-office:dbos' }])
  // DBOS does not close what it has not opened.
  await bench.rest()
  await expect.poll(bench.openWithDbos, { timeout: 3000 }).toBe(0)
})

it('starts again when nobody answers any more in any of its connections', async () => {
  const mail = createSimulatedMail()
  const write = (key: string) => {
    const text = { subject: 'Prueba', paragraphs: ['Hola.'], closing: 'Adiós.' }
    return enqueueAccountMail(
      test.accounts.db,
      key,
      composeMail({ to: `${key}@a.example`, ...text }),
    )
  }
  const received = () => mail.inbox.map(({ to }) => to)
  await work({ checkEveryMs: 300, mail })
  await start(saves, 'before')
  await write('before')
  expect(await timesOnceOver(saves, 'before')).toBe(1)
  await expect.poll(received).toEqual(['before@a.example'])
  expect(proxy.kill('')).toBeGreaterThan(5)
  await expect.poll(warned).toContain('ha perdido su turno')
  await start(saves, 'after')
  await write('after')
  expect(await timesOnceOver(saves, 'after')).toBe(1)
  await expect.poll(received).toEqual(['before@a.example', 'after@a.example'])
})

it('says why it cannot have its turn back, every few minutes, and goes on as soon as it can', async () => {
  await work({ askEveryMs: 20 })
  complaints.mockClear()
  const itsRoom = `ALTER DATABASE "${flowsDatabase(test.config)}" CONNECTION LIMIT`
  vi.useFakeTimers({ toFake: ['performance'] })
  try {
    await admin.query(`${itsRoom} 0`)
    expect(await bench.cut(THE_TURN)).toBe(1)
    await expect.poll(warned).toContain('ha perdido su turno')
    // Not at once: it could be only for a moment.
    await wait(200)
    expect(complaints).not.toHaveBeenCalled()
    for (const times of [1, 2]) {
      const howMany = () => {
        // Its time counts from the first time that it could not, which may not have come yet.
        if (times === 1) vi.advanceTimersByTime(11_000)
        return complaints.mock.calls.length
      }
      if (times > 1) vi.advanceTimersByTime(5 * 60_000)
      await expect.poll(howMany).toBe(times)
      expect(complaints.mock.lastCall?.[0]).toMatch(/^El worker .*53300/s)
      await wait(100)
      expect(complaints).toHaveBeenCalledTimes(times)
    }
  } finally {
    vi.useRealTimers()
    await admin.query(`${itsRoom} -1`)
  }
  await start(saves, 'with room again')
  expect(await timesOnceOver(saves, 'with room again')).toBe(1)
})

it('takes nothing back from the one that has its turn, although it does not know yet', async () => {
  await work({ checkEveryMs: 3000 })
  await start(waits, 'of the next one')
  await expect.poll(notes).toContain('of the next one waits')
  expect(proxy.kill(ASKS_FOR_THE_TURN)).toBe(1)
  const next = await test.connect('dbos')
  await next.query("SELECT pg_advisory_lock(hashtext('parlix-office:worker'))")
  await inDbos('of the next one', "owner_xid = 'another', executor_id = 'another worker'")
  await wake(waits, 'of the next one')
  await expect.poll(warned).toContain('ha perdido su turno')
  const isStillTheirs = "SELECT FROM dbos.workflow_status WHERE executor_id = 'another worker'"
  expect(await count(dbos, isStillTheirs)).toBe(1)
  await next.end()
  expect(await timesOnceOver(waits, 'of the next one', 'of the next one was woken')).toBe(1)
})
