import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { ensureOrganization } from '../../src/db/index.ts'
import { startFlow, wakeFlow } from '../../src/flows/index.ts'
import { answer, errand, notesOf } from './errand.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { startProcess, stopProcesses } from './processes.ts'

const orgId = randomUUID()
const ERRAND = { name: errand('').name }
const PATIENCE = { timeout: 25_000, interval: 50 }

let test: TestDatabase
/** Whoever the flows ask outside. It answers at once, except the first time to the one called so. */
const asked: string[] = []
let heldBack: ServerResponse | null = null
const outside = createServer((request, response) => {
  const id = request.url?.slice(1) ?? ''
  asked.push(id)
  if (id === 'outside' && !heldBack) heldBack = response
  else response.end('hola')
})

beforeAll(async () => {
  test = await createTestDatabase({ flows: true })
  await ensureOrganization(test.config, { id: orgId, name: 'Prueba', slug: orgId })
  outside.listen(0, '127.0.0.1')
  await once(outside, 'listening')
})
afterAll(async () => {
  await stopProcesses()
  outside.closeAllConnections()
  outside.close()
  await test?.destroy()
})

const startWorkerProcess = () => {
  const { port } = outside.address() as AddressInfo
  const env = { PARLIX_DB_NAME: test.config.name, OUTSIDE: `http://127.0.0.1:${port}` }
  return startProcess('test/db/errand-process.ts', env, 'Worker en marcha')
}
const start = (id: string) => test.database.withOrg(orgId, (tx) => startFlow(tx, ERRAND, id))
const notes = () => notesOf(test.database, orgId)

it('killed with a flow at each point, the next worker finishes them and nothing is done twice', async () => {
  const [admin, dbos] = [await test.connect('admin'), await test.connect('dbos')]
  const stepsOf = async (id: string) => {
    const query = 'SELECT name, result FROM flow_step WHERE flow_id = $1'
    const { rows } = await admin.query<{ name: string; result: unknown }>(query, [id])
    return Object.fromEntries(rows.map(({ name, result }) => [name, result]))
  }
  const watcher = await test.connect('admin')
  const blocked = async () => {
    const query = "SELECT FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = 'Lock'"
    return (await watcher.query(query, [test.config.name])).rowCount
  }

  // About to write down its first step, because somebody else is writing the same one. If it had already
  // saved what the step does, it would be done again.
  await start('unmarked')
  await admin.query('BEGIN')
  await admin.query(
    `INSERT INTO flow_step (org_id, flow, flow_id, number, name) VALUES ($1, $2, 'unmarked', 1, '')`,
    [orgId, ERRAND.name],
  )
  const worker = await startWorkerProcess()
  await expect.poll(blocked, PATIENCE).toBe(1)

  await start('asleep')
  await expect.poll(() => stepsOf('asleep'), PATIENCE).toHaveProperty('look')
  await start('outside')
  await expect.poll(() => heldBack, PATIENCE).toBeTruthy()

  // Half way through saving its first step.
  await watcher.query("SELECT pg_advisory_lock(hashtext('half'))")
  await start('half')
  await expect.poll(blocked, PATIENCE).toBe(2)

  // With its first step saved in our database, and DBOS trying to write down that it is done.
  await dbos.query('BEGIN; LOCK TABLE dbos.operation_outputs IN EXCLUSIVE MODE')
  await start('unheard')
  await expect.poll(notes, PATIENCE).toContain('unheard: first')

  const numbers: Record<string, unknown> = {}
  for (const id of ['asleep', 'outside', 'unheard']) numbers[id] = (await stepsOf(id)).first
  await worker.kill()
  // What it was telling DBOS dies with it, as in a power cut: otherwise Postgres would still write it.
  await dbos.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity
    WHERE datname = current_database() AND pid <> pg_backend_pid()`)
  await dbos.query('COMMIT')
  await admin.query('ROLLBACK')

  // While nobody is there, somebody answers.
  const ids = ['asleep', 'outside', 'half', 'unheard', 'unmarked']
  await test.database.withOrg(orgId, async (tx) => {
    for (const id of ids) {
      await answer(tx, id)
      await wakeFlow(tx, ERRAND, id)
    }
  })
  const before = asked.length
  await startWorkerProcess()
  // Postgres does not know yet that whoever was saving this is dead: the next one has to wait.
  await expect.poll(blocked, PATIENCE).toBe(2)
  await watcher.query("SELECT pg_advisory_unlock(hashtext('half'))")

  const finished = "SELECT FROM flow WHERE state = 'finished'"
  await expect.poll(async () => (await admin.query(finished)).rowCount, PATIENCE).toBe(ids.length)
  for (const id of ['half', 'unmarked']) numbers[id] = (await stepsOf(id)).first
  const all = await notes()
  for (const id of ids) {
    const own = all.filter((label) => label.startsWith(`${id}: `))
    expect(own.toSorted(), id).toEqual([
      `${id}: answered`,
      `${id}: first`,
      // What the first step gave is still the same, although the process that got it is dead.
      `${id}: number ${numbers[id]}`,
      `${id}: second, hola`,
      `${id}: third`,
    ])
  }
  // Outside, whoever was not heard is asked again. Whoever was, is not.
  expect(asked.slice(before).toSorted()).toEqual(['half', 'outside', 'unheard', 'unmarked'])
})
