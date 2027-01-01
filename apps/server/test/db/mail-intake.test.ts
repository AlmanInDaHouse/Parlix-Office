import { randomUUID } from 'node:crypto'
import { brisaNorte, brisaNorteMailbox } from '@office/testkit'
import { eq } from 'drizzle-orm'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { type OrgTx, type Outside, openOutside } from '../../src/db/index.ts'
import { openReception } from '../../src/modules/comms/index.ts'
import {
  mailbox,
  mailMessage,
  mailThread,
  mailThreadDepartment,
} from '../../src/modules/comms/tables.ts'
import { tasksOfMail } from '../../src/modules/work/index.ts'
import { task } from '../../src/modules/work/tables.ts'
import {
  type Arriving,
  createSimulatedInbox,
  type SimulatedInbox,
} from '../../src/ports/simulated-inbox.ts'
import { seedCompany } from '../../src/seed/demo.ts'
import { agentCompany } from './agents.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { door, untilWaiting } from './waiting.ts'
import { agentCalled, eventsOf } from './work.ts'

// How what clients write gets in (spec 302): in its thread and once, whatever it brings and however it comes. Nobody
// reads it here, and there is no worker: what each one gives rise to stays waiting.

const orgId = brisaNorte.id
const support = agentCalled('Agente de atención')
let test: TestDatabase
let outside: Outside
let inbox: SimulatedInbox
let reception: ReturnType<typeof openReception>
let errors: ReturnType<typeof vi.spyOn>

beforeAll(async () => {
  test = await createTestDatabase()
  outside = openOutside(test.config)
  await seedCompany(test.config, test.database, brisaNorte)
})
afterAll(async () => {
  await outside?.close()
  await test?.destroy()
})
beforeEach(() => {
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  inbox = createSimulatedInbox()
  reception = open()
  return () => vi.restoreAllMocks()
})

const open = (database: Pick<TestDatabase['database'], 'withOrg'> = test.database) =>
  openReception({ database, listCompanies: outside.listCompanies, inbox, tasks: tasksOfMail })
const never = new AbortController().signal
const look = () => reception.look(never)
const inCompany = <T>(run: (tx: OrgTx) => Promise<T>) => test.database.withOrg(orgId, run)

/** Somebody that nobody knows, each time. */
const newClient = (name = 'Inés Vidal') => ({ name, email: `${randomUUID()}@cliente.example` })
const arrive = (mail: Partial<Arriving> = {}) =>
  inbox.arrive({
    to: brisaNorteMailbox,
    from: newClient(),
    subject: 'Aire para la oficina',
    text: 'Hola. ¿Me pueden ayudar?',
    ...mail,
  })
const rowsOf = (messageId: string) =>
  inCompany((tx) => tx.select().from(mailMessage).where(eq(mailMessage.messageId, messageId)))
const rowOf = async (messageId: string) => {
  const rows = await rowsOf(messageId)
  const [row] = rows
  if (!row || rows.length > 1) throw new Error(`Hay ${rows.length} correos`)
  return row
}
const tasksIn = (threadId: string) =>
  inCompany((tx) => tx.select().from(task).where(eq(task.threadId, threadId)))
const eventOf = async (id: string) =>
  (await eventsOf(test.database, orgId)).find(
    (event) => event.type === 'mail.received' && event.data.messageId === id,
  )

describe('a mail to the address of the company', () => {
  it('is in its thread, with its task and its event, and the task does not say what it says', async () => {
    const from = newClient()
    const id = arrive({ from, subject: 'Mi asunto secreto', text: 'Mi texto secreto' })
    await look()
    const message = await rowOf(id)
    expect(message).toMatchObject({
      direction: 'in',
      subject: 'Mi asunto secreto',
      text: 'Mi texto secreto',
      fromEmail: from.email,
      fromName: from.name,
      unanswered: null,
      problem: null,
      reading: null,
    })
    const [thread] = await inCompany((tx) =>
      tx.select().from(mailThread).where(eq(mailThread.id, message.threadId)),
    )
    expect(thread).toMatchObject({ clientEmail: from.email, subject: 'Mi asunto secreto' })
    const [opened, ...more] = await tasksIn(message.threadId)
    expect(more).toEqual([])
    expect(opened).toMatchObject({
      id: message.taskId,
      title: 'Correo de un cliente',
      origin: 'mail',
      trusted: false,
      requestedBy: { type: 'external', id: null, label: 'Un cliente' },
      status: 'queued',
    })
    expect(JSON.stringify(opened)).not.toContain('secreto')
    expect(await eventOf(message.id)).toMatchObject({
      taskId: message.taskId,
      target: { type: 'department', id: support.departmentId },
      data: { threadId: message.threadId, subject: 'Mi asunto secreto' },
    })
    const departments = await inCompany((tx) =>
      tx
        .select()
        .from(mailThreadDepartment)
        .where(eq(mailThreadDepartment.threadId, message.threadId)),
    )
    expect(departments.map(({ departmentId }) => departmentId)).toEqual([support.departmentId])
  })

  it('does not come in twice, whoever looks and however many times', async () => {
    const id = arrive()
    await Promise.all([open().look(never), open().look(never), look()])
    await open().look(never)
    const message = await rowOf(id)
    expect(await tasksIn(message.threadId)).toHaveLength(1)
  })

  it('nor does the same one when it is there twice, but an id that somebody else has used first does not keep it out', async () => {
    const from = newClient()
    const id = arrive({ from })
    arrive({ from, messageId: id })
    const other = newClient('Otra persona')
    arrive({ from: other, messageId: id })
    await look()
    const rows = await rowsOf(id)
    expect(rows.map(({ fromEmail }) => fromEmail).toSorted()).toEqual(
      [from.email, other.email].toSorted(),
    )
    expect(rows[0]?.threadId).not.toBe(rows[1]?.threadId)
    // Nor is it something that has gone wrong, to be tried again.
    expect(inbox.asked.open).toBe(3)
    await look()
    expect(inbox.asked.open).toBe(3)
  })

  it('without an id is known by what the server calls it', async () => {
    const from = newClient()
    arrive({ from, messageId: '' })
    await look()
    await open().look(never)
    const rows = await inCompany((tx) =>
      tx.select().from(mailMessage).where(eq(mailMessage.fromEmail, from.email)),
    )
    expect(rows).toHaveLength(1)
  })

  it('comes in only if it got there after the address was set, and to that address', async () => {
    const [box] = await inCompany((tx) => tx.select().from(mailbox))
    const old = arrive({ at: new Date((box?.since.getTime() ?? 0) - 1) })
    const other = arrive({ to: 'otra@brisanorte.example' })
    const copied = arrive({ to: ['otra@brisanorte.example', brisaNorteMailbox.toUpperCase()] })
    await look()
    expect(await rowsOf(old)).toEqual([])
    expect(await rowsOf(other)).toEqual([])
    expect(await rowsOf(copied)).toHaveLength(1)
    // And what is not for the company is not even opened: everybody's mail is in the same place.
    expect(inbox.asked.open).toBe(1)
  })

  it('is of the company that it was sent to, and no other gets to know', async () => {
    const { inCompany: inTheirs, helper: agentId, support: departmentId } = await agentCompany(test)
    const address = `${randomUUID()}@otra.example`
    // The clock of the database and ours are not the same one: a moment ago, so that it is before all of them.
    const since = new Date(Date.now() - 1000)
    await inTheirs((tx) => tx.insert(mailbox).values({ address, agentId, departmentId, since }))
    const from = newClient()
    const ours = arrive({ from })
    const its = arrive({ from, to: address })
    const both = arrive({ from, to: [address, brisaNorteMailbox] })
    await look()
    // The same client, who says to one what they were talking about with the other.
    const mixed = arrive({ from, to: address, headers: { 'In-Reply-To': `<${ours}>` } })
    await look()

    const idsIn = async (rows: Promise<{ messageId: string }[]>) =>
      (await rows).map(({ messageId }) => messageId).toSorted()
    const isFrom = eq(mailMessage.fromEmail, from.email)
    const inOurs = inCompany((tx) => tx.select().from(mailMessage).where(isFrom))
    expect(await idsIn(inOurs)).toEqual([ours, both].toSorted())
    const rows = await inTheirs((tx) => tx.select().from(mailMessage))
    expect(await idsIn(Promise.resolve(rows))).toEqual([its, both, mixed].toSorted())
    expect(new Set(rows.map(({ threadId }) => threadId)).size).toBe(3)
  })

  it('asks the database nothing while nobody has written', async () => {
    const asked = vi.fn()
    const spied = open({
      withOrg: (...args) => {
        asked()
        return test.database.withOrg(...args)
      },
    })
    arrive()
    await spied.look(never)
    expect(asked).toHaveBeenCalled()
    asked.mockClear()
    for (let times = 0; times < 5; times++) await spied.look(never)
    expect(asked).not.toHaveBeenCalled()
    expect(inbox.asked).toMatchObject({ mark: 6, since: 1, open: 1 })
  })
})

describe('the thread', () => {
  const answering = (...ids: string[]) => ({
    'In-Reply-To': `<${ids[0]}>`,
    References: ids.map((id) => `<${id}>`).join(' '),
  })

  it('goes on with what it answers, and the same task while it is open', async () => {
    const from = newClient()
    const first = arrive({ from })
    await look()
    const second = arrive({ from, subject: 'Otra cosa', headers: answering(first) })
    await look()
    const [one, other] = [await rowOf(first), await rowOf(second)]
    expect(other.threadId).toBe(one.threadId)
    expect(other.taskId).toBe(one.taskId)
  })

  it('with the task closed, another one in the same thread', async () => {
    const from = newClient()
    const first = arrive({ from })
    await look()
    const one = await rowOf(first)
    await inCompany((tx) =>
      tx
        .update(task)
        .set({ status: 'done', closedAt: new Date() })
        .where(eq(task.id, one.taskId ?? '')),
    )
    const second = arrive({ from, headers: answering(first) })
    await look()
    const other = await rowOf(second)
    expect(other.threadId).toBe(one.threadId)
    expect(other.taskId).not.toBe(one.taskId)
  })

  it('is not that of somebody else, whatever a mail says that it answers, and nobody is told that it exists', async () => {
    const first = arrive({ subject: 'Presupuesto de Inés' })
    await look()
    const second = arrive({
      subject: 'Re: Presupuesto de Inés',
      from: newClient('Inés Vidal'),
      headers: answering(first),
    })
    await look()
    const [one, other] = [await rowOf(first), await rowOf(second)]
    expect(other.threadId).not.toBe(one.threadId)
    expect(other.taskId).not.toBe(one.taskId)
    expect(JSON.stringify(other)).not.toContain(one.threadId)
    expect(errors).not.toHaveBeenCalled()
  })

  it('is not found by the subject', async () => {
    const from = newClient()
    const [first, second] = [
      arrive({ from }),
      arrive({ from, subject: 'Re: Aire para la oficina' }),
    ]
    await look()
    expect((await rowOf(second)).threadId).not.toBe((await rowOf(first)).threadId)
  })

  it('is one for two that come at once, whoever takes each of them in', async () => {
    const from = newClient()
    const first = arrive({ from })
    await look()
    const ids = [1, 2, 3, 4].map(() => arrive({ from, headers: answering(first) }))
    await Promise.all([open().look(never), open().look(never), open().look(never)])
    const { threadId, taskId } = await rowOf(first)
    for (const id of ids) expect(await rowOf(id)).toMatchObject({ threadId, taskId })
    expect(await tasksIn(threadId)).toHaveLength(1)
  })

  it('is one too when the answer gets in while the first one is still getting in', async () => {
    const from = newClient()
    const first = arrive({ from })
    const isIn = door()
    const goesOn = door()
    const slow = openReception({
      database: test.database,
      listCompanies: outside.listCompanies,
      inbox,
      tasks: {
        async take(tx, mail) {
          isIn.open()
          await goesOn.opened
          return tasksOfMail.take(tx, mail)
        },
      },
    }).look(never)
    await isIn.opened
    // Somebody else looks, in another process, and all that they see is the second one.
    inbox = createSimulatedInbox()
    const second = arrive({ from, headers: answering(first) })
    const other = open().look(never)
    await untilWaiting(test, 1, other)
    goesOn.open()
    await Promise.all([slow, other])
    const { threadId, taskId } = await rowOf(first)
    expect(await rowOf(second)).toMatchObject({ threadId, taskId })
  })
})

describe('what a machine sends', () => {
  const daemon = { name: 'Mail Delivery System', email: 'MAILER-DAEMON@mx.example' }
  it.each<[string, Partial<Arriving>, RegExp]>([
    [
      'an answer of somebody who is away',
      { headers: { 'Auto-Submitted': 'auto-replied' } },
      /máquina/,
    ],
    [
      'one with a comment in it',
      { headers: { 'Auto-Submitted': '(vacaciones) Auto-Generated; x=1' } },
      /máquina/,
    ],
    ['a newsletter', { headers: { Precedence: 'bulk' } }, /a muchos/],
    ['a list', { headers: { Precedence: 'List' } }, /a muchos/],
    [
      'one without anybody to go back to',
      { headers: { 'Return-Path': '<>' } },
      /aviso de un servidor/,
    ],
    ['a bounce', { from: daemon }, /aviso de un servidor/],
    [
      'a report',
      { headers: { 'Content-Type': 'multipart/report; boundary=x' } },
      /aviso de un servidor/,
    ],
    ['one from nobody', { from: null }, /dirección a la que contestar/],
    [
      'one from our own address',
      { from: { name: 'Yo', email: brisaNorteMailbox } },
      /nuestra propia/,
    ],
  ])('%s is kept in its thread without work, and says why', async (_, mail, why) => {
    const id = arrive(mail)
    await look()
    const message = await rowOf(id)
    expect(message).toMatchObject({ taskId: null, unanswered: expect.stringMatching(why) })
    expect(await tasksIn(message.threadId)).toEqual([])
    expect(await eventOf(message.id)).toMatchObject({ taskId: null })
  })

  it('what says that a person wrote it is answered', async () => {
    const id = arrive({
      headers: { 'Auto-Submitted': 'no', 'Return-Path': '<ines@cliente.example>' },
    })
    await look()
    expect((await rowOf(id)).taskId).not.toBeNull()
  })
})

describe('whatever it brings', () => {
  it('a name and a subject of thousands of letters are kept whole, and told cut', async () => {
    const from = { name: 'Ñ'.repeat(5000), email: newClient().email }
    const subject = 'Asunto '.repeat(3000)
    const id = arrive({ from, subject })
    await look()
    const message = await rowOf(id)
    expect(message).toMatchObject({ fromName: from.name, subject })
    const event = await eventOf(message.id)
    expect(event?.type === 'mail.received' && event.data.subject.length).toBeLessThanOrEqual(300)
    expect(event?.type === 'mail.received' && event.data.from.length).toBeLessThanOrEqual(300)
  })

  it('what Postgres does not take is left out, and an id of any length is one', async () => {
    const from = newClient('In\0és \ud83d')
    const messageId = `${'x'.repeat(4000)}@cliente.example`
    arrive({ from, messageId, subject: 'A\0sunto', text: 'Te\0xto \udc00' })
    arrive({ from, messageId })
    await look()
    const rows = await inCompany((tx) =>
      tx.select().from(mailMessage).where(eq(mailMessage.fromEmail, from.email)),
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ subject: 'Asunto' })
    expect(rows[0]?.messageId.length).toBeLessThanOrEqual(250)
  })

  it('of one that is only a page, the words are kept: no images, no addresses, and nothing that could not be seen', async () => {
    const id = arrive({
      text: '',
      html: `<style>p{}</style><p>Hola:</p><p>Quiero <b>dos</b> equipos.</p>
        <img src="https://espia.example/a.png" alt="x"><a href="https://trampa.example/x">aquí</a>
        <script>alert(1)</script>`,
    })
    await look()
    const { text } = await rowOf(id)
    expect(text).toContain('Quiero dos equipos.')
    expect(text).toContain('aquí')
    for (const part of ['espia', 'trampa', 'alert', '<', 'p{}']) expect(text).not.toContain(part)
  })

  it('the files that come with it are named', async () => {
    const id = arrive({ attachments: [{ name: 'plano\0.pdf', bytes: 1234 }] })
    await look()
    expect((await rowOf(id)).attachments).toEqual([{ name: 'plano.pdf', bytes: 1234 }])
  })

  it('whoever reads it is warned of who it is not from, and of where they would like the answer', async () => {
    const taken = arrive({ from: { ...newClient(), name: 'LAURA benitez (Ventas)' } })
    const elsewhere = arrive({ headers: { 'Reply-To': 'Otro <otro@trampa.example>' } })
    const fine = arrive()
    await look()
    const person = brisaNorte.people.find(({ name }) => name === 'Laura Benítez')
    expect((await rowOf(taken)).warnings).toEqual(
      person ? [expect.stringContaining('Firma como «Laura Benítez»')] : [],
    )
    expect((await rowOf(elsewhere)).warnings).toEqual([
      expect.stringContaining('otro@trampa.example'),
    ])
    expect((await rowOf(fine)).warnings).toEqual([])
  })
})

describe('what cannot be', () => {
  it('one that fails does not stop the ones behind, and in the end it comes in saying that nobody can read it', async () => {
    const broken = arrive({ subject: 'Roto' })
    const behind = arrive()
    inbox.beforeOpening = async ({ messageId }) => {
      if (messageId === broken) throw new Error('No hay quien lo abra')
      return undefined
    }
    await look()
    expect(await rowsOf(behind)).toHaveLength(1)
    expect(await rowsOf(broken)).toEqual([])
    for (let times = 0; times < 5; times++) await look()
    expect(await rowOf(broken)).toMatchObject({
      subject: 'Roto',
      text: '',
      problem: expect.stringContaining('Está entero en el servidor de correo'),
      taskId: expect.any(String),
    })
    // Once it is in, nobody tries again.
    const asked = inbox.asked.open
    await look()
    expect(inbox.asked.open).toBe(asked)
  })

  it('without the database nothing is lost, nor counted as the fault of any mail', async () => {
    const id = arrive()
    let isDown = true
    const cut = open({
      withOrg: (...args) => {
        if (isDown && args[2] === undefined) {
          throw Object.assign(new pg.DatabaseError('', 0, 'error'), { code: '57P01' })
        }
        return test.database.withOrg(...args)
      },
    })
    for (let times = 0; times < 7; times++) await expect(cut.look(never)).rejects.toThrow()
    isDown = false
    await cut.look(never)
    expect(await rowOf(id)).toMatchObject({ problem: null, text: 'Hola. ¿Me pueden ayudar?' })
  })
})
