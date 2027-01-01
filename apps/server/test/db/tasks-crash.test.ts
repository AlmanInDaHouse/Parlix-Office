import { once } from 'node:events'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { AgentLive } from '@office/contracts/api'
import { brisaNorte } from '@office/testkit'
import type pg from 'pg'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { listAgentsLive } from '../../src/modules/agents/index.ts'
import { answerQuestion, createTask, readTask } from '../../src/modules/work/index.ts'
import { openMemoryStorage } from '../../src/ports/storage.ts'
import { seedCompany } from '../../src/seed/demo.ts'
import { seedDemoDocuments } from '../../src/seed/demo-documents.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { startProcess, stopProcesses } from './processes.ts'
import {
  agentCalled,
  dutyCalled,
  eventsOf,
  expectEventsTellItAll,
  isCallOf,
  isStep,
  personIn,
  statusOf,
  stepsOf,
} from './work.ts'

// The test that rules (spec 203): the process dies with a task at each point where it can be, and the
// next one finishes them all. What had been paid for is not asked for again, and nothing is there twice.

const orgId = brisaNorte.id
const PATIENCE = { timeout: 40_000, interval: 50 }

let test: TestDatabase
let admin: pg.Client
let before: AgentLive[]
/** Every call to a model, in order, whoever asked for it. */
const asked: string[] = []
/** Which ones are left without an answer. */
let holdBack = (_call: string) => false
const heldBack = new Map<string, ServerResponse>()
const outside = createServer((request, response) => {
  const call = decodeURIComponent(request.url?.slice(1) ?? '')
  asked.push(call)
  if (holdBack(call)) heldBack.set(call, response)
  else response.end('sigue')
})

beforeAll(async () => {
  test = await createTestDatabase({ flows: true })
  admin = await test.connect('admin')
  await seedCompany(test.config, test.database, brisaNorte)
  await seedDemoDocuments(test.database, openMemoryStorage())
  before = await test.database.withOrg(orgId, listAgentsLive)
  outside.listen(0, '127.0.0.1')
  await once(outside, 'listening')
})
afterEach(stopProcesses)
afterAll(async () => {
  outside.closeAllConnections()
  outside.close()
  await test?.destroy()
})

const startWorkerProcess = () => {
  const { port } = outside.address() as AddressInfo
  return startProcess(
    'test/db/task-process.ts',
    { PARLIX_DB_NAME: test.config.name, OUTSIDE: `http://127.0.0.1:${port}` },
    'Worker en marcha',
  )
}
const callsOf = (taskId: string) => asked.filter((call) => call.startsWith(taskId))
const blocked = async () => {
  const query = "SELECT FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = 'Lock'"
  return (await admin.query(query, [test.config.name])).rowCount
}
const kindsOf = async (taskId: string) =>
  (await stepsOf(test.database, orgId, taskId)).map(({ kind, status }) => `${kind} ${status}`)

it('killed half way through a turn, between two steps and while it waits for somebody, it all gets done once', async () => {
  const marta = personIn(test.database, 'Marta Quiroga', 'owner')
  const ask = async (text: string) => (await createTask(marta, { text, budgetUsd: null })).id
  const worker = await startWorkerProcess()

  // Half way through a turn: the model has answered twice, and is thinking about the third time.
  const offer = await ask(
    'Prepara una oferta para climatizar una oficina de 80 m² con falso techo.\n- Sala de 40 m²\n- Despacho de 20 m²',
  )
  holdBack = (call) => isCallOf(call, offer, 'work') && callsOf(offer).length === 4
  await expect.poll(() => heldBack.size, PATIENCE).toBe(1)
  const [half = ''] = heldBack.keys()
  holdBack = () => false

  // Between two steps: it is planned, and its agent has the other one in its hands.
  const next = await ask('Prepara una oferta para climatizar un local de 60 m² con falso techo.')
  await expect.poll(() => kindsOf(next), PATIENCE).toContain('work waiting')

  // Waiting for a person.
  const doubt = await ask('Mira lo de siempre.')
  await expect.poll(() => statusOf(test.database, orgId, doubt), PATIENCE).toBe('waiting_person')

  // Half way through saving that an agent begins.
  await admin.query('BEGIN')
  await admin.query('SELECT FROM agent_state WHERE agent_id = $1 FOR UPDATE', [
    agentCalled('Agente de administración').id,
  ])
  const bill = await ask('Mira qué vencimiento tiene la factura de la tarifa.')
  await expect.poll(blocked, PATIENCE).toBeGreaterThan(0)

  await worker.kill()
  await admin.query('COMMIT')

  // While nobody is there, somebody answers.
  const [question] = (await readTask(marta, doubt)).questions
  const answered = { optionId: dutyCalled('Equipos y red').id, text: null }
  await answerQuestion(marta, question?.id ?? '', answered)

  await startWorkerProcess()
  const all = [offer, next, doubt, bill]
  for (const id of all) {
    await expect.poll(() => statusOf(test.database, orgId, id), PATIENCE).toBe('done')
  }

  // Of all the calls, only the one that never got its answer is made again.
  const twice = asked.filter((call, index) => asked.indexOf(call) !== index)
  expect(twice).toEqual([half])

  const worked = ['plan done', 'assign done', 'work done', 'review done', 'close done']
  expect(await kindsOf(offer)).toEqual(worked)
  expect(await kindsOf(next)).toEqual(worked)
  expect(await kindsOf(bill)).toEqual(worked)
  expect(await kindsOf(doubt)).toEqual(['plan done', 'plan done', 'close done'])
  const { rows: offers } = await admin.query(
    "SELECT task_id FROM document WHERE kind = 'offer' ORDER BY created_at",
  )
  expect(offers).toEqual([{ task_id: offer }, { task_id: next }])

  // Each step says once that it begins, and once how it ends.
  const said = (await eventsOf(test.database, orgId))
    .filter(isStep)
    .map(({ data }) => `${data.stepId} ${data.status}`)
  expect(said.toSorted()).toEqual([...new Set(said)].toSorted())
  await expectEventsTellItAll(test.database, orgId, before)
  const states = (await test.database.withOrg(orgId, listAgentsLive)).map(({ state }) => state)
  expect(new Set(states)).toEqual(new Set(['idle']))

  // And nothing is left behind of what each turn was keeping to go on.
  const left = await admin.query("SELECT name FROM flow WHERE state <> 'finished'")
  expect(left.rows).toEqual([])
  expect((await admin.query('SELECT FROM task_round')).rowCount).toBe(0)
}, 120_000)
