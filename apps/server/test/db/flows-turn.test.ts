import { DBOS } from '@dbos-inc/dbos-sdk'
import type pg from 'pg'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { takeTurn } from '../../src/db/index.ts'
import { openBench, PATIENCE, THE_TURN } from './bench.ts'
import type { TestDatabase } from './harness.ts'
import { asked, asks, doorOf, saves, savesSlowly, timesAsked, waits } from './some-flows.ts'

const bench = openBench([saves, savesSlowly, waits, asks])
const { ours, theirs, count, notes, start, wake, stateOf, timesOnceOver, inDbos, work, rest } =
  bench
const { cut, blocked, openWithDbos } = bench
let test: TestDatabase
let admin: pg.Client
let dbos: pg.Client
const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {})
const warned = () => warnings.mock.calls.flat().join('\n')

beforeAll(async () => {
  ;({ test, admin, dbos } = await bench.open())
  await work()
})
afterAll(() => bench.close())

it('does not start if two flows have the same name, and leaves the turn free', async () => {
  await rest()
  const twice = [saves, { ...waits, name: saves.name }]
  await expect(work({ flows: twice })).rejects.toThrow('test.saves')
  await work()
  await start(saves, 'after the mistake')
  expect(await timesOnceOver(saves, 'after the mistake')).toBe(1)
})

it('leaves nothing going on if it cannot start', async () => {
  await rest()
  await work({ graceMs: 0 })
  await start(asks, 'false start')
  await expect.poll(() => timesAsked('false start'), PATIENCE).toBe(1)
  await rest()
  // Somebody had taken it up again, and died before beginning: DBOS begins it on its own.
  await inDbos('false start', "status = 'ENQUEUED', queue_name = '_dbos_internal_queue'")
  const listen = async () => {
    await vi.waitFor(() => expect(timesAsked('false start')).toBe(2), PATIENCE)
    throw new Error('no se puede escuchar')
  }
  // Whoever were still going on when DBOS is no longer there would fail, and be left broken.
  const shutdown = DBOS.shutdown.bind(DBOS)
  vi.spyOn(DBOS, 'shutdown').mockImplementationOnce(async () => {
    await shutdown()
    doorOf('false start').resolve('it')
    await new Promise((resolve) => setTimeout(resolve, 100))
  })
  const failing = work({ database: { ...test.database, listen } })
  await expect(failing).rejects.toThrow('no se puede escuchar')
  await expect.poll(openWithDbos, { timeout: 3000 }).toBe(0)
  await wake(asks, 'false start')
  await work()
  expect(await timesOnceOver(asks, 'false start', 'false start got it')).toBe(1)
})

it('does nothing that DBOS believes to be half way until it has looked at our database', async () => {
  await rest()
  await work({ graceMs: 0 })
  await start(asks, 'half way')
  await expect.poll(() => timesAsked('half way'), PATIENCE).toBe(1)
  await start(waits, 'over')
  await expect.poll(notes, PATIENCE).toContain('over waits')
  await rest()
  // This one is over, but DBOS has it in its queue, and begins it by itself.
  await admin.query("UPDATE flow SET state = 'finished' WHERE id = 'over'")
  await admin.query("DELETE FROM flow_step WHERE flow_id = 'over'")
  await dbos.query("DELETE FROM dbos.operation_outputs WHERE workflow_uuid LIKE '%/over'")
  await inDbos('over', "status = 'ENQUEUED', queue_name = '_dbos_internal_queue'")
  const companies = Promise.withResolvers<string[]>()
  await work({ listCompanies: () => companies.promise })
  const isBegun =
    "SELECT FROM dbos.workflow_status WHERE status = 'SUCCESS' AND workflow_uuid LIKE '%/over'"
  await expect.poll(() => count(dbos, isBegun), PATIENCE).toBe(1)
  expect(await timesOnceOver(waits, 'over', 'over waits')).toBe(1)
  // By now it would have begun the other one as well, had it been its own.
  expect(timesAsked('half way')).toBe(1)
  companies.resolve([ours, theirs])
  doorOf('half way').resolve('it')
  await wake(asks, 'half way')
  expect(await timesOnceOver(asks, 'half way', 'half way got it')).toBe(1)
  expect(timesAsked('half way')).toBe(2)
})

it('waits while another one has the turn, and works as soon as it lets go', async () => {
  await rest()
  const turn = await takeTurn(test.config)
  if (!turn) throw new Error('El turno tendría que estar libre')
  await work()
  await start(saves, 'my turn')
  expect(await takeTurn(test.config)).toBeNull()
  expect(await stateOf(saves, 'my turn')).toBe('waiting')
  await turn.release()
  expect(await timesOnceOver(saves, 'my turn')).toBe(1)
})

it('starts again by itself if it loses it, and nothing is saved twice', async () => {
  await admin.query("SELECT pg_advisory_lock(hashtext('saving'))")
  await start(savesSlowly, 'saving')
  await start(asks, 'asking')
  await start(waits, 'sleeping')
  await expect.poll(blocked, PATIENCE).toBe(1)
  await expect.poll(() => timesAsked('asking'), PATIENCE).toBe(1)
  await expect.poll(notes, PATIENCE).toContain('sleeping waits')

  expect(await cut(THE_TURN)).toBe(1)
  // The one before is still saving its step when the next one gets there: it has to wait for it.
  await expect.poll(blocked, PATIENCE).toBe(2)
  await expect.poll(() => timesAsked('asking'), PATIENCE).toBe(2)
  await admin.query("SELECT pg_advisory_unlock(hashtext('saving'))")
  doorOf('asking').resolve('it')
  await wake(asks, 'asking')
  await wake(waits, 'sleeping')

  expect(await timesOnceOver(savesSlowly, 'saving')).toBe(1)
  expect(await timesOnceOver(asks, 'asking', 'asking got it')).toBe(1)
  expect(await timesOnceOver(waits, 'sleeping', 'sleeping was woken')).toBe(1)
})

it('lets go of everything if another one gets it, and leaves the queue of DBOS to that one', async () => {
  const next = await test.connect('dbos')
  const pid = (await next.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
  const itsTurn = next.query("SELECT pg_advisory_lock(hashtext('parlix-office:worker'))")
  const isInLine = `SELECT FROM pg_stat_activity WHERE pid = ${pid} AND wait_event_type = 'Lock'`
  await expect.poll(() => count(dbos, isInLine), PATIENCE).toBe(1)
  await start(asks, 'lost')
  await expect.poll(() => timesAsked('lost'), PATIENCE).toBe(1)
  warnings.mockClear()
  expect(await cut(`${THE_TURN} AND pid <> ${pid}`)).toBe(1)
  await itsTurn

  await expect.poll(() => asked, PATIENCE).toContain('lost, left there')
  const connected = `SELECT FROM pg_stat_activity
    WHERE usename = 'parlix_dbos' AND datname = current_database()
      AND pid NOT IN (pg_backend_pid(), ${pid})`
  await expect.poll(() => count(dbos, connected), PATIENCE).toBe(0)
  await expect.poll(warned, PATIENCE).toContain('ha perdido su turno')

  await next.end()
  doorOf('lost').resolve('it')
  await wake(asks, 'lost')
  expect(await timesOnceOver(asks, 'lost', 'lost got it')).toBe(1)
})

it('goes on after a restart of Postgres, and does the step that was cut again', async () => {
  await admin.query("SELECT pg_advisory_lock(hashtext('restart'))")
  await start(savesSlowly, 'restart')
  await expect.poll(blocked, PATIENCE).toBe(1)
  expect(await cut("usename IN ('parlix_app', 'parlix_dbos')")).toBeGreaterThan(3)
  await admin.query("SELECT pg_advisory_unlock(hashtext('restart'))")
  expect(await timesOnceOver(savesSlowly, 'restart')).toBe(1)
  await start(saves, 'after the restart')
  expect(await timesOnceOver(saves, 'after the restart')).toBe(1)
})
