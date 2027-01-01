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

/**
 * Where its flow is when the process dies, from the moment that somebody approves it until there is nothing left to
 * do. Each one is fixed by stopping the worker as it writes that, and what had been written by then is looked at.
 */
const POINTS = [
  {
    // It has heard that somebody has decided, and has not done anything about it.
    when: 'right after it is approved',
    on: 'INSERT ON flow_step',
    writes: "NEW.name = 'waitForWake'",
    left: { outcome: null, mails: 0 },
  },
  {
    when: 'about to leave the mail',
    on: 'INSERT ON outbox',
    writes: 'true',
    left: { outcome: null, mails: 0 },
  },
  {
    when: 'with the mail left, about to write down that it is done',
    on: 'UPDATE ON action',
    writes: 'NEW.outcome IS NOT NULL',
    left: { outcome: null, mails: 0 },
  },
  {
    when: 'with everything done, about to save it',
    on: 'INSERT ON flow_step',
    writes: "NEW.name = 'carry out'",
    left: { outcome: null, mails: 0 },
  },
  {
    when: 'with everything saved, about to end',
    on: 'UPDATE ON flow',
    writes: "NEW.state = 'finished'",
    left: { outcome: 'done', mails: 1 },
  },
]
const STOP = 301

it('killed at each point since it is approved, each one goes out once, and what nobody approved does not', async () => {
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
  /** Whoever gets to where it is told stays there, and is cut off as it dies: it does not go on by itself. */
  await admin.query(`CREATE FUNCTION public.stop_here() RETURNS trigger LANGUAGE plpgsql AS
    $$ BEGIN PERFORM pg_advisory_xact_lock(${STOP}); RETURN NEW; END $$`)
  const isStuck = `FROM pg_stat_activity
    WHERE datname = current_database() AND wait_event_type = 'Lock' AND wait_event = 'advisory'`

  let worker = await startWorkerProcess()
  const [waiting, unwanted] = [await ask(), await ask()]
  const all = [waiting]

  for (const [index, { when, on, writes, left }] of POINTS.entries()) {
    const taskId = await ask()
    all.push(taskId)
    const { id } = await actionOf(taskId)
    const its = on.includes('outbox') ? 'action_id' : on.includes('flow_step') ? 'flow_id' : 'id'
    await admin.query(`SELECT pg_advisory_lock(${STOP})`)
    await admin.query(`CREATE TRIGGER stop_here BEFORE ${on} FOR EACH ROW
      WHEN (NEW.${its} = '${id}' AND ${writes}) EXECUTE FUNCTION public.stop_here()`)
    await approve(taskId)
    await expect
      .poll(async () => (await watcher.query(`SELECT ${isStuck}`)).rowCount, PATIENCE)
      .toBe(1)
    await worker.kill()
    await watcher.query(`SELECT pg_terminate_backend(pid) ${isStuck}`)
    await admin.query(`DROP TRIGGER stop_here ON ${on.split(' ON ')[1]}`)
    await admin.query(`SELECT pg_advisory_unlock(${STOP})`)

    const row = await actionOf(taskId)
    expect({ outcome: row.outcome, mails: (await mailsOf(id)).length }, when).toEqual(left)
    expect(row.status).toBe('approved')
    // While it waited for somebody, who decides with nobody there.
    if (index === 0) await approve(waiting)
    worker = await startWorkerProcess()
    await isDone(taskId)
  }
  await isDone(waiting)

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
  const open = async () =>
    (
      await admin.query(
        "SELECT id FROM flow WHERE name = 'approvals.action' AND state <> 'finished'",
      )
    ).rows
  await expect.poll(open, PATIENCE).toEqual([{ id: (await actionOf(unwanted)).id }])
}, 240_000)
