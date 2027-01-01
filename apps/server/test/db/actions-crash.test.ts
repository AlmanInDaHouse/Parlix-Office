import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { AgentLive } from '@office/contracts/api'
import { brisaNorte } from '@office/testkit'
import { eq } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { listAgentsLive } from '../../src/modules/agents/index.ts'
import { decideApproval } from '../../src/modules/approvals/index.ts'
import { action } from '../../src/modules/approvals/tables.ts'
import { createTask, tasksOfActions } from '../../src/modules/work/index.ts'
import { seedCompany } from '../../src/seed/demo.ts'
import { reply } from './actions.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { startProcess, stopProcesses } from './processes.ts'
import { finishes, plansFor, uses } from './task-bench.ts'
import { agentCalled, expectEventsTellItAll, isCallOf, personIn, statusOf } from './work.ts'

// The process dies with an action at each point where it can be, and the next one goes on (spec 301). Each one
// goes out once, and the ones that nobody had approved do not.

const orgId = brisaNorte.id
const PATIENCE = { timeout: 40_000, interval: 50 }
const support = agentCalled('Agente de atención')

let test: TestDatabase
let admin: pg.Client
let watcher: pg.Client
let before: AgentLive[]
/** What the model says: to plan it for support, which proposes an answer and finishes. */
const model = createServer((request, response) => {
  const call = decodeURIComponent(request.url?.slice(1) ?? '')
  const [taskId = ''] = call.split(' ')
  const say = (answer: unknown) => response.end(JSON.stringify(answer))
  if (isCallOf(call, taskId, 'plan')) return say(plansFor(support.id))
  if (!isCallOf(call, taskId, 'work')) return response.end('sigue')
  say(call.endsWith(' 0') ? uses('mail.reply', reply(`Hola de ${taskId}.`)) : finishes('Hecho.'))
})

beforeAll(async () => {
  test = await createTestDatabase({ flows: true })
  admin = await test.connect('admin')
  watcher = await test.connect('admin')
  await seedCompany(test.config, test.database, brisaNorte)
  before = await test.database.withOrg(orgId, listAgentsLive)
  model.listen(0, '127.0.0.1')
  await once(model, 'listening')
})
afterAll(async () => {
  await stopProcesses()
  model.closeAllConnections()
  model.close()
  await test?.destroy()
})

const startWorkerProcess = () => {
  const { port } = model.address() as AddressInfo
  return startProcess(
    'test/db/task-process.ts',
    { PARLIX_DB_NAME: test.config.name, OUTSIDE: `http://127.0.0.1:${port}` },
    'Worker en marcha',
  )
}
const actionOf = async (taskId: string) => {
  const rows = await test.database.withOrg(orgId, (tx) =>
    tx.select().from(action).where(eq(action.taskId, taskId)),
  )
  const [row] = rows
  if (!row || rows.length > 1) throw new Error(`Hay ${rows.length} acciones`)
  return row
}
const mailsOf = async (actionId: string) =>
  (await watcher.query('SELECT status, message FROM outbox WHERE action_id = $1', [actionId])).rows
const isDone = (taskId: string) =>
  expect.poll(() => statusOf(test.database, orgId, taskId), PATIENCE).toBe('done')

it('killed while it waits, right after it is approved, and half way through doing it, each one goes out once', async () => {
  const marta = personIn(test.database, 'Marta Quiroga', 'owner')
  const ask = async () => {
    const { id } = await createTask(marta, { text: 'Contesta a Inés.', budgetUsd: null })
    await expect.poll(() => statusOf(test.database, orgId, id), PATIENCE).toBe('waiting_approval')
    return id
  }
  const approve = async (taskId: string) => {
    const { id, contentHash } = await actionOf(taskId)
    const decision = { decision: 'approved', contentHash, note: null } as const
    await decideApproval(marta, id, decision, tasksOfActions)
  }
  /** Comes back when the worker has done everything up to writing there, and cannot. */
  const stuckWriting = async (table: string, run: () => Promise<unknown>) => {
    await admin.query('BEGIN')
    await admin.query(`LOCK TABLE ${table} IN EXCLUSIVE MODE`)
    await run()
    const query = `SELECT FROM pg_stat_activity
      WHERE datname = $1 AND wait_event_type = 'Lock' AND query ~* $2`
    const stuck = async () =>
      (await watcher.query(query, [test.config.name, `insert into "?${table}"?`])).rowCount
    await expect.poll(stuck, PATIENCE).toBeGreaterThan(0)
  }

  const first = await startWorkerProcess()
  const [waiting, approved, leaving, left, unwanted] = [
    await ask(),
    await ask(),
    await ask(),
    await ask(),
    await ask(),
  ]
  const all = [waiting, approved, leaving, left]

  // Half way through doing it: about to leave the mail.
  await stuckWriting('outbox', () => approve(leaving))
  await first.kill()
  await admin.query('ROLLBACK')
  const half = await actionOf(leaving)
  expect(half).toMatchObject({ status: 'approved', outcome: null })
  expect(await mailsOf(half.id)).toEqual([])
  // While it waited for somebody, who decides with nobody there.
  await approve(waiting)

  const second = await startWorkerProcess()
  await isDone(leaving)
  await isDone(waiting)
  // With everything done, and only lacking to write down that the flow has gone past there.
  await stuckWriting('flow_step', () => approve(left))
  await second.kill()
  await admin.query('ROLLBACK')
  expect(await actionOf(left)).toMatchObject({ status: 'approved', outcome: null })

  const third = await startWorkerProcess()
  await isDone(left)
  // Approved, and the power goes off at once.
  await approve(approved)
  await third.kill()

  await startWorkerProcess()
  await isDone(approved)

  for (const taskId of all) {
    const { id, status, outcome } = await actionOf(taskId)
    expect({ status, outcome }).toEqual({ status: 'approved', outcome: 'done' })
    await expect
      .poll(async () => (await mailsOf(id)).map((mail) => mail.status), PATIENCE)
      .toEqual(['sent'])
    const [{ message }] = await mailsOf(id)
    expect(message.text).toContain(`Hola de ${taskId}.`)
    const audited = "SELECT action FROM audit_log WHERE subject ->> 'id' = $1 ORDER BY at"
    const { rows } = await admin.query(audited, [id])
    expect(rows.map((row) => row.action)).toEqual(['approval.approved', 'action.done'])
  }
  // And after all that, what nobody has approved has not gone anywhere.
  expect(await actionOf(unwanted)).toMatchObject({ status: 'pending', outcome: null })
  expect(await statusOf(test.database, orgId, unwanted)).toBe('waiting_approval')
  expect((await admin.query('SELECT FROM outbox')).rowCount).toBe(all.length)
  await expectEventsTellItAll(test.database, orgId, before)
  const open = await admin.query(
    "SELECT id FROM flow WHERE name = 'approvals.action' AND state <> 'finished'",
  )
  expect(open.rows).toEqual([{ id: (await actionOf(unwanted)).id }])
}, 180_000)
