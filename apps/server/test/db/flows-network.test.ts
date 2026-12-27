import type pg from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { type Database, flowsDatabase, openDatabase } from '../../src/db/index.ts'
import type { WorkerOptions } from '../../src/worker/index.ts'
import { openBench, PATIENCE } from './bench.ts'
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
  await database.close()
  await proxy.close()
})
afterAll(() => bench.close())

/** A worker with a network between it and Postgres. */
async function work(options: Partial<WorkerOptions> = {}) {
  const config = { ...test.config, port: proxy.port }
  database = openDatabase(config)
  await bench.work({ config, database, ...options })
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
  await work({ checkEveryMs: 300 })
  await start(saves, 'before')
  expect(await timesOnceOver(saves, 'before')).toBe(1)
  expect(proxy.kill('')).toBeGreaterThan(5)
  await expect.poll(warned, PATIENCE).toContain('ha perdido su turno')
  await start(saves, 'after')
  expect(await timesOnceOver(saves, 'after')).toBe(1)
})

it('takes nothing back from the one that has its turn, although it does not know yet', async () => {
  await work({ checkEveryMs: 3000 })
  await start(waits, 'of the next one')
  await expect.poll(notes, PATIENCE).toContain('of the next one waits')
  expect(proxy.kill('parlix-office:worker')).toBe(1)
  const next = await test.connect('dbos')
  await next.query("SELECT pg_advisory_lock(hashtext('parlix-office:worker'))")
  await inDbos('of the next one', "owner_xid = 'another', executor_id = 'another worker'")
  await wake(waits, 'of the next one')
  await expect.poll(warned, PATIENCE).toContain('ha perdido su turno')
  const isStillTheirs = "SELECT FROM dbos.workflow_status WHERE executor_id = 'another worker'"
  expect(await count(dbos, isStillTheirs)).toBe(1)
  await next.end()
  expect(await timesOnceOver(waits, 'of the next one', 'of the next one was woken')).toBe(1)
})
