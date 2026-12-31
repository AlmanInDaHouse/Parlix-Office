import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type pg from 'pg'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { ensureOrganization } from '../../src/db/index.ts'
import { startFlow, wakeFlow } from '../../src/flows/index.ts'
import { answer, errand, expectOnce, notesOf } from './errand.ts'
import { idOf, nameOf, withNames } from './flow-ids.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { startProcess, stopProcesses } from './processes.ts'
import { openProxy } from './proxy.ts'

const orgId = randomUUID()
const ERRAND = { name: errand('').name }
const PATIENCE = { timeout: 25_000, interval: 50 }
/** For what needs several processes, one after another. */
const SLOW = 60_000

let test: TestDatabase
let admin: pg.Client
let watcher: pg.Client
let dbos: pg.Client
/** Whoever the flows ask outside. It answers at once, except the first time to these ones. */
const heldBack = new Map<string, ServerResponse | null>([
  ['outside', null],
  ['left behind', null],
])
const asked: string[] = []
const outside = createServer((request, response) => {
  const id = nameOf(request.url?.slice(1) ?? '')
  asked.push(id)
  if (heldBack.get(id) === null) heldBack.set(id, response)
  else response.end('hola')
})

beforeAll(async () => {
  test = await createTestDatabase({ flows: true })
  await ensureOrganization(test.config, { id: orgId, name: 'Prueba', slug: orgId })
  ;[admin, watcher] = [await test.connect('admin'), await test.connect('admin')]
  dbos = await test.connect('dbos')
  outside.listen(0, '127.0.0.1')
  await once(outside, 'listening')
})
afterEach(stopProcesses)
afterAll(async () => {
  outside.closeAllConnections()
  outside.close()
  await test?.destroy()
})

const startWorkerProcess = (env: Record<string, string> = {}, ready = 'Worker en marcha') => {
  const { port } = outside.address() as AddressInfo
  return startProcess(
    'test/db/errand-process.ts',
    { PARLIX_DB_NAME: test.config.name, OUTSIDE: `http://127.0.0.1:${port}`, ...env },
    ready,
  )
}
const start = (id: string, queue?: string) =>
  test.database.withOrg(orgId, (tx) => startFlow(tx, ERRAND, idOf(id), { queue }))
const answerAll = (ids: string[]) =>
  test.database.withOrg(orgId, async (tx) => {
    for (const id of ids) {
      await answer(tx, idOf(id))
      await wakeFlow(tx, ERRAND, idOf(id))
    }
  })
const notes = async () => (await notesOf(test.database, orgId)).map(withNames)
const stepsOf = async (id: string) => {
  const { rows } = await watcher.query('SELECT name FROM flow_step WHERE flow_id = $1', [idOf(id)])
  return rows.map(({ name }) => name)
}
const blocked = async () => {
  const query = "SELECT FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = 'Lock'"
  return (await watcher.query(query, [test.config.name])).rowCount
}
const statesOf = async (ids: string[]) => {
  const { rows } = await watcher.query('SELECT state FROM flow WHERE id = ANY($1)', [ids.map(idOf)])
  return rows.map(({ state }) => state)
}
async function expectAllOnce(ids: string[]) {
  await expect.poll(() => statesOf(ids), PATIENCE).toEqual(ids.map(() => 'finished'))
  const all = await notes()
  for (const id of ids) {
    const { own, once } = expectOnce(all, id)
    expect(own, id).toEqual(once)
  }
}

it(
  'killed with a flow at each point, the next worker finishes them and nothing is done twice',
  async () => {
    // About to write down its first step, because somebody else is writing the same one. If it had already
    // saved what the step does, it would be done again.
    await start('unmarked')
    await admin.query('BEGIN')
    await admin.query(
      `INSERT INTO flow_step (org_id, flow, flow_id, number, name) VALUES ($1, $2, $3, 1, '')`,
      [orgId, ERRAND.name, idOf('unmarked')],
    )
    const worker = await startWorkerProcess()
    await expect.poll(blocked, PATIENCE).toBe(1)

    await start('asleep')
    await expect.poll(() => stepsOf('asleep'), PATIENCE).toContain('look')
    await start('outside', 'Ana')
    await expect.poll(() => heldBack.get('outside'), PATIENCE).toBeTruthy()
    // While that one is not over, this one does not begin.
    await start('queues up', 'Ana')

    // Half way through saving its first step.
    await watcher.query(`SELECT pg_advisory_lock(hashtext('${idOf('half')}'))`)
    await start('half')
    await expect.poll(blocked, PATIENCE).toBe(2)

    // With its first step saved in our database, and DBOS trying to write down that it is done.
    await dbos.query('BEGIN; LOCK TABLE dbos.operation_outputs IN EXCLUSIVE MODE')
    await start('unheard')
    await expect.poll(async () => (await notes()).join(), PATIENCE).toContain('unheard: first')

    await worker.kill()
    // What it was telling DBOS dies with it, as in a power cut: otherwise Postgres would still write it.
    await dbos.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity
    WHERE datname = current_database() AND pid <> pg_backend_pid()`)
    await dbos.query('COMMIT')
    await admin.query('ROLLBACK')

    // While nobody is there, somebody answers.
    const ids = ['asleep', 'outside', 'queues up', 'half', 'unheard', 'unmarked']
    await answerAll(ids)
    const before = asked.length
    await startWorkerProcess()
    // Postgres does not know yet that whoever was saving this is dead: the next one has to wait.
    await expect.poll(blocked, PATIENCE).toBe(2)
    await watcher.query(`SELECT pg_advisory_unlock(hashtext('${idOf('half')}'))`)
    await expectAllOnce(ids)
    // Outside, whoever was not heard is asked again. Whoever was, is not.
    const again = ['half', 'outside', 'queues up', 'unheard', 'unmarked']
    expect(asked.slice(before).toSorted()).toEqual(again)
    const inQueue = (await notes()).filter((label) => /^(outside|queues up): /.test(label))
    const nextBegins = inQueue.findIndex((label) => label.startsWith('queues up: first'))
    expect(inQueue.slice(nextBegins).filter((label) => label.startsWith('outside'))).toEqual([])
  },
  SLOW,
)

it(
  'one that has lost its turn without knowing breaks nothing of what the next one has taken up',
  async () => {
    const proxy = await openProxy(test.config)
    const before = await startWorkerProcess({ PARLIX_PG_PORT: String(proxy.port) })
    const nextOne = startWorkerProcess({}, 'Este espera su turno')
    await start('dreams on')
    await expect.poll(() => stepsOf('dreams on'), PATIENCE).toContain('look')
    await start('left behind')
    await expect.poll(() => heldBack.get('left behind'), PATIENCE).toBeTruthy()
    await watcher.query(`SELECT pg_advisory_lock(hashtext('${idOf('still saving')}'))`)
    await start('still saving')
    await expect.poll(blocked, PATIENCE).toBe(1)

    // Postgres takes the connection of its turn for closed. It does not get to know.
    const next = await nextOne
    expect(proxy.kill("pg_try_advisory_lock(hashtext('parlix-office:worker'))")).toBe(1)
    await expect.poll(() => asked.filter((id) => id === 'left behind'), PATIENCE).toHaveLength(2)
    await expect.poll(blocked, PATIENCE).toBe(2)

    // From here on, both have everything in their hands.
    heldBack.get('left behind')?.end('hola')
    await watcher.query(`SELECT pg_advisory_unlock(hashtext('${idOf('still saving')}'))`)
    const ids = ['dreams on', 'left behind', 'still saving']
    await answerAll(ids)
    await expectAllOnce(ids)
    expect(before.said()).not.toContain('Se ha roto')
    proxy.bury()
    await expect.poll(before.said, PATIENCE).toContain('ha perdido su turno')

    // It is as good as new for when its turn comes.
    await next.kill()
    await start('at last')
    await answerAll(['at last'])
    await expectAllOnce(['at last'])
    await before.kill()
    await proxy.close()
  },
  SLOW,
)
