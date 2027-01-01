import { once } from 'node:events'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { brisaNorte } from '@office/testkit'
import { eq } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { decideApproval } from '../../src/modules/approvals/index.ts'
import { action } from '../../src/modules/approvals/tables.ts'
import { mailbox } from '../../src/modules/comms/tables.ts'
import { tasksOfActions } from '../../src/modules/work/index.ts'
import { createMailpit } from '../../src/ports/mailpit.ts'
import { seedCompany } from '../../src/seed/demo.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { leaveWitness, mailpitPorts, mailsTo, newAddress, readMail, tidyUp } from './mailpit.ts'
import { startProcess, stopProcesses } from './processes.ts'
import { isCallOf, personIn, statusOf } from './work.ts'

// The process dies as a mail gets in, as it is read and as it is answered (spec 302), with the Mailpit of this
// computer at both ends. Whatever happens, each mail is one, gives rise to one task and gets one answer.

const orgId = brisaNorte.id
const PATIENCE = { timeout: 40_000, interval: 50 }
/** Only of this test: Mailpit is the same for everybody who works in this computer. */
const address = newAddress('clientes-que-escriben')

let test: TestDatabase
let admin: pg.Client
let watcher: pg.Client
const asked: string[] = []
/** What the model is thinking about, when it is told to take its time. */
let isSlow = (_call: string) => false
const thinking = new Set<ServerResponse>()
const model = createServer((request, response) => {
  const call = decodeURIComponent(request.url?.slice(1) ?? '')
  asked.push(call)
  if (isSlow(call)) return thinking.add(response)
  return response.end('sigue')
})

beforeAll(async () => {
  test = await createTestDatabase({ flows: true })
  admin = await test.connect('admin')
  watcher = await test.connect('admin')
  await seedCompany(test.config, test.database, brisaNorte)
  await test.database.withOrg(orgId, (tx) => tx.update(mailbox).set({ address }))
  await leaveWitness()
  model.listen(0, '127.0.0.1')
  await once(model, 'listening')
})
afterAll(async () => {
  await stopProcesses()
  model.closeAllConnections()
  model.close()
  await tidyUp()
  await test?.destroy()
})

const startWorkerProcess = () => {
  const { port } = model.address() as AddressInfo
  return startProcess(
    'test/db/mail-process.ts',
    { PARLIX_DB_NAME: test.config.name, OUTSIDE: `http://127.0.0.1:${port}` },
    'Worker en marcha',
  )
}
const writes = async (email: string) => {
  const freely = { signal: new AbortController().signal, confirm: async () => {} }
  const text = 'El aparato del despacho no enfría. ¿Puede pasarse alguien?'
  const { outcome } = await createMailpit(mailpitPorts()).send(
    {
      messageId: `<${email}>`,
      from: { name: 'Inés Vidal', address: email },
      to: address,
      subject: `No enfría ${email}`,
      text,
      html: `<p>${text}</p>`,
    },
    freely,
  )
  expect(outcome).toBe('delivered')
}
const rowsOf = async (text: string, values: unknown[]) => (await watcher.query(text, values)).rows
const messagesOf = (email: string) =>
  rowsOf(
    `SELECT m.direction, m.task_id AS "taskId", m.reading IS NOT NULL AS "isRead"
     FROM mail_message m JOIN mail_thread t ON t.id = m.thread_id
     WHERE t.client_email = $1 ORDER BY m.at`,
    [email],
  )
const taskOf = async (email: string): Promise<string> => {
  await expect.poll(async () => (await messagesOf(email)).length, PATIENCE).toBeGreaterThan(0)
  return (await messagesOf(email))[0].taskId
}
const approve = async (taskId: string) => {
  const waiting = async () =>
    test.database.withOrg(orgId, (tx) => tx.select().from(action).where(eq(action.taskId, taskId)))
  await expect.poll(async () => (await waiting()).length, PATIENCE).toBe(1)
  const [row] = await waiting()
  if (!row) throw new Error('No ha propuesto nada')
  const marta = personIn(test.database, 'Marta Quiroga', 'owner')
  const decision = { decision: 'approved', contentHash: row.contentHash, note: null } as const
  await decideApproval(marta, row.id, decision, tasksOfActions)
}

/**
 * Where it is when the process dies. Each one is fixed by stopping the worker as it writes that, and then what had
 * been written by then is looked at: all of it, or nothing.
 */
const POINTS: {
  name: string
  on: string
  writes(email: string): string
  /** Whether somebody has already let the answer go. */
  isLet: boolean
  left: { messages: number; actions: number; mails: number; delivered: number }
}[] = [
  {
    name: 'recibir',
    on: 'INSERT ON mail_message',
    writes: (email) => `NEW.direction = 'in' AND NEW.from_email = '${email}'`,
    isLet: false,
    left: { messages: 0, actions: 0, mails: 0, delivered: 0 },
  },
  {
    name: 'contar-que-ha-llegado',
    on: 'INSERT ON event',
    writes: (email) => `NEW.type = 'mail.received' AND NEW.data ->> 'from' LIKE '%${email}%'`,
    isLet: false,
    left: { messages: 0, actions: 0, mails: 0, delivered: 0 },
  },
  {
    name: 'guardar-la-lectura',
    on: 'UPDATE ON mail_message',
    writes: (email) => `NEW.reading IS NOT NULL AND NEW.from_email = '${email}'`,
    isLet: false,
    left: { messages: 1, actions: 0, mails: 0, delivered: 0 },
  },
  {
    name: 'proponer',
    on: 'INSERT ON action',
    writes: (email) => `NEW.recipient = '${email}'`,
    isLet: false,
    left: { messages: 1, actions: 0, mails: 0, delivered: 0 },
  },
  {
    name: 'dejar-la-respuesta',
    on: 'INSERT ON mail_message',
    writes: (email) => `NEW.direction = 'out' AND NEW.subject LIKE '%${email}%'`,
    isLet: true,
    left: { messages: 1, actions: 1, mails: 0, delivered: 0 },
  },
  {
    // It has left, and nobody has written it down. The next one has to find out instead of sending it again.
    name: 'apuntar-que-ha-salido',
    on: 'UPDATE ON outbox',
    writes: (email) => `NEW.status = 'sent' AND NEW.message ->> 'to' = '${email}'`,
    isLet: true,
    left: { messages: 2, actions: 1, mails: 1, delivered: 1 },
  },
]
const STOP = 302

it('killed as it gets a mail in, reads it or answers it, each mail is one, with one task and one answer', async () => {
  await admin.query(`CREATE FUNCTION public.stop_here() RETURNS trigger LANGUAGE plpgsql AS
    $$ BEGIN PERFORM pg_advisory_xact_lock(${STOP}); RETURN NEW; END $$`)
  const isStuck = `FROM pg_stat_activity
    WHERE datname = current_database() AND wait_event_type = 'Lock' AND wait_event = 'advisory'`
  let worker = await startWorkerProcess()
  const clients: string[] = []

  for (const { name, on, writes: what, isLet, left } of POINTS) {
    const email = newAddress(name)
    clients.push(email)
    if (isLet) {
      await writes(email)
      await expect
        .poll(async () => statusOf(test.database, orgId, await taskOf(email)), PATIENCE)
        .toBe('waiting_approval')
    }
    await admin.query(`SELECT pg_advisory_lock(${STOP})`)
    await admin.query(`CREATE TRIGGER stop_here BEFORE ${on} FOR EACH ROW
      WHEN (${what(email)}) EXECUTE FUNCTION public.stop_here()`)
    if (isLet) await approve(await taskOf(email))
    else await writes(email)
    await expect.poll(async () => (await rowsOf(`SELECT ${isStuck}`, [])).length, PATIENCE).toBe(1)
    await worker.kill()
    await watcher.query(`SELECT pg_terminate_backend(pid) ${isStuck}`)
    await admin.query(`DROP TRIGGER stop_here ON ${on.split(' ON ')[1]}`)
    await admin.query(`SELECT pg_advisory_unlock(${STOP})`)

    const found = {
      messages: (await messagesOf(email)).length,
      actions: (await rowsOf('SELECT FROM action WHERE recipient = $1', [email])).length,
      mails: (await rowsOf(`SELECT FROM outbox WHERE message ->> 'to' = $1`, [email])).length,
      delivered: (await mailsTo(email)).length,
    }
    expect(found, name).toEqual(left)
    worker = await startWorkerProcess()
    if (!isLet) await approve(await taskOf(email))
  }

  // And while the model was reading: that question is the only one that is asked again.
  const slow = newAddress('mientras-lee')
  clients.push(slow)
  const before = asked.length
  isSlow = (call) => call.includes(' mail_reading ')
  await writes(slow)
  await expect.poll(() => thinking.size, PATIENCE).toBe(1)
  await worker.kill()
  isSlow = () => false
  worker = await startWorkerProcess()
  const taskId = await taskOf(slow)
  await approve(taskId)
  await expect.poll(() => statusOf(test.database, orgId, taskId), PATIENCE).toBe('done')
  const calls = asked.slice(before).filter((call) => call.startsWith(taskId))
  const twice = calls.filter((call, index) => calls.indexOf(call) !== index)
  expect(twice.map((call) => isCallOf(call, taskId, 'mail_reading'))).toEqual([true])

  for (const email of clients) {
    const id = await taskOf(email)
    await expect.poll(() => statusOf(test.database, orgId, id), PATIENCE).toBe('done')
    await expect
      .poll(
        () => rowsOf(`SELECT status FROM outbox WHERE message ->> 'to' = $1`, [email]),
        PATIENCE,
      )
      .toEqual([{ status: 'sent' }])
    expect(await messagesOf(email), email).toEqual([
      { direction: 'in', taskId: id, isRead: true },
      { direction: 'out', taskId: id, isRead: false },
    ])
    const threads = await rowsOf('SELECT id FROM mail_thread WHERE client_email = $1', [email])
    expect(threads).toHaveLength(1)
    expect(await rowsOf('SELECT id FROM task WHERE thread_id = $1', [threads[0].id])).toHaveLength(
      1,
    )
    for (const type of ['mail.received', 'mail.sent']) {
      const told = await rowsOf('SELECT FROM event WHERE type = $1 AND task_id = $2', [type, id])
      expect(told, `${type} ${email}`).toHaveLength(1)
    }
    const [got, ...more] = await mailsTo(email)
    expect(more).toEqual([])
    if (!got) throw new Error('No ha llegado la respuesta')
    expect((await readMail(got)).Text).toMatch(/^Este mensaje lo ha escrito un asistente/)
  }
  const left = await rowsOf("SELECT name FROM flow WHERE state <> 'finished'", [])
  expect(left).toEqual([])
}, 300_000)
