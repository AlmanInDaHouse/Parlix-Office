import { randomUUID } from 'node:crypto'
import type { MailReading } from '@office/contracts'
import type { MailThreadCard } from '@office/contracts/api'
import { brisaNorte } from '@office/testkit'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { OrgTx } from '../../src/db/index.ts'
import type { OrgContext } from '../../src/http/context.ts'
import { actionsOfMail } from '../../src/modules/approvals/index.ts'
import { listThreads, readThread } from '../../src/modules/comms/read-threads.ts'
import { mailMessage, mailThread, mailThreadDepartment } from '../../src/modules/comms/tables.ts'
import { tasksOfMails } from '../../src/modules/work/index.ts'
import { type task, taskDepartment } from '../../src/modules/work/tables.ts'
import { enqueueOutgoing } from '../../src/outbox/index.ts'
import { outbox } from '../../src/outbox/tables.ts'
import { seedCompany } from '../../src/seed/demo.ts'
import { addAction } from './actions.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { addTask, agentCalled, personIn } from './work.ts'

// The threads with clients, as people see them (spec 302): each one those that go through a department whose work they
// read, with what was written to the letter and who has to do something now.

const support = agentCalled('Agente de atención')
const sales = agentCalled('Agente de marketing')
const facts = { actions: actionsOfMail, tasks: tasksOfMails }
let test: TestDatabase
let marta: OrgContext
/** Runs the department of whoever reads the address. */
let nuria: OrgContext
/** Runs another one. */
let ivan: OrgContext
let auditor: OrgContext
beforeAll(async () => {
  test = await createTestDatabase()
  await seedCompany(test.config, test.database, brisaNorte)
  const { database } = test
  marta = personIn(database, 'Marta Quiroga', 'owner')
  nuria = personIn(database, 'Nuria Campos', 'manager', { manages: [support.departmentId ?? ''] })
  ivan = personIn(database, 'Iván Peralta', 'manager', { manages: [sales.departmentId ?? ''] })
  auditor = personIn(database, 'Olga Auditora', 'auditor')
})
afterAll(() => test?.destroy())
const inCompany = <T>(run: (tx: OrgTx) => Promise<T>) => test.database.withOrg(brisaNorte.id, run)

const reading = (missing: string[], givesOrders: boolean): MailReading => ({
  intent: 'technical',
  summary: 'No enfría.',
  client: { name: null, company: null, phone: null },
  facts: [],
  missing,
  givesOrders,
})
const ELSEWHERE =
  'Pide que se le conteste en «otra@hilos.example». La respuesta va a quien escribe.'

let minute = 0
const nextAt = () => new Date(Date.parse('2027-01-02T09:00:00Z') + ++minute * 60_000)

/** A thread as it is left, without anybody having worked on it. */
async function addThread(
  departmentIds: (string | null)[],
  {
    status = null,
    answer = null,
    missing = [],
    givesOrders = false,
  }: {
    status?: (typeof task.$inferSelect)['status'] | null
    /** How what was answered is going. */
    answer?: (typeof outbox.$inferSelect)['status'] | null
    missing?: string[]
    givesOrders?: boolean
  } = {},
) {
  const email = `${randomUUID()}@hilos.example`
  return inCompany(async (tx) => {
    const [thread] = await tx
      .insert(mailThread)
      .values({ clientEmail: email, clientName: 'Inés Vidal', subject: 'Aire para la oficina' })
      .returning()
    const threadId = thread?.id ?? ''
    for (const departmentId of departmentIds)
      if (departmentId) await tx.insert(mailThreadDepartment).values({ threadId, departmentId })
    const isOver = status && ['done', 'failed', 'cancelled'].includes(status)
    const taskId = status
      ? await addTask(tx, {
          status,
          origin: 'mail',
          threadId,
          requestedBy: { type: 'external', id: null, label: 'Un cliente' },
          ...(isOver && { closedAt: new Date() }),
        })
      : null
    for (const departmentId of departmentIds)
      if (departmentId && taskId) await tx.insert(taskDepartment).values({ taskId, departmentId })
    await tx.insert(mailMessage).values({
      threadId,
      direction: 'in',
      messageId: email,
      at: nextAt(),
      subject: 'Aire para la oficina',
      text: 'El aire no enfría.',
      fromEmail: email,
      fromName: 'Inés Vidal',
      attachments: [{ name: 'foto.jpg', bytes: 1200 }],
      warnings: [ELSEWHERE],
      taskId,
      ...(taskId
        ? { reading: reading(missing, givesOrders) }
        : { unanswered: 'Lo ha enviado una máquina.' }),
    })
    if (!answer || !taskId) return { threadId, taskId, email, actionId: null, outboxId: null }
    const actionId = await addAction(tx, {
      taskId,
      agentId: support.id,
      departmentId: support.departmentId ?? null,
      agentName: support.name,
      status: 'approved',
      decidedBy: nuria.actor,
      decidedAt: new Date(),
      outcome: 'done',
      carriedOutAt: new Date(),
    })
    const outboxId = randomUUID()
    const message = { kind: 'mail' as const, to: email, subject: 'Re: Aire', text: 'Hola.' }
    const its = { id: outboxId, actionId }
    await enqueueOutgoing(tx, `mail.reply:${actionId}`, { ...message, html: '<p>Hola.</p>' }, its)
    await tx
      .update(outbox)
      .set({
        status: answer,
        detail: ['failed', 'doubtful'].includes(answer) ? 'No ha salido.' : null,
        sentAt: answer === 'sent' ? new Date() : null,
      })
      .where(eq(outbox.id, outboxId))
    await tx.insert(mailMessage).values({
      threadId,
      direction: 'out',
      messageId: outboxId,
      at: nextAt(),
      subject: 'Re: Aire',
      text: 'Hola.',
      agentId: support.id,
      agentName: support.name,
      actionId,
      byItself: false,
      outboxId,
      taskId,
    })
    return { threadId, taskId, email, actionId, outboxId }
  })
}

const listFor = (who: OrgContext, query: Partial<Parameters<typeof listThreads>[1]> = {}) =>
  listThreads(who, { limit: 100, ...query }, facts)
const idsFor = async (who: OrgContext, query?: Parameters<typeof listFor>[1]) =>
  (await listFor(who, query)).threads.map(({ id }) => id)
const cardOf = async (threadId: string, who = marta): Promise<MailThreadCard> =>
  (await readThread(who, threadId, facts)).thread

describe('who reads a thread', () => {
  it('is whoever reads the work of any department that it has gone through', async () => {
    const own = await addThread([support.departmentId ?? null])
    const both = await addThread([support.departmentId ?? null, sales.departmentId ?? null])
    const ofNone = await addThread([null])
    const seen = async (id: string) => {
      const all = { marta, nuria, ivan, auditor }
      const names: string[] = []
      for (const [name, who] of Object.entries(all)) {
        const isListed = (await idsFor(who)).includes(id)
        const isOpened = await readThread(who, id, facts).then(
          () => true,
          () => false,
        )
        expect(isOpened, `${name} ve lo mismo en la lista y al abrirlo`).toBe(isListed)
        if (isListed) names.push(name)
      }
      return names
    }
    expect(await seen(own.threadId)).toEqual(['marta', 'nuria', 'auditor'])
    expect(await seen(both.threadId)).toEqual(['marta', 'nuria', 'ivan', 'auditor'])
    // Of no department, it is for whoever reads the work of the whole company.
    expect(await seen(ofNone.threadId)).toEqual(['marta', 'auditor'])
    expect((await cardOf(ofNone.threadId)).departmentIds).toEqual([])
    expect((await cardOf(both.threadId)).departmentIds).toEqual([
      support.departmentId,
      sales.departmentId,
    ])
  })

  it('and whoever does not is not told that there is one', async () => {
    const { threadId } = await addThread([support.departmentId ?? null])
    const nothing = { code: 'not_found', message: 'Ese hilo no existe, o no puedes verlo.' }
    for (const id of [threadId, randomUUID(), 'no-es-nada'])
      await expect(readThread(ivan, id, facts)).rejects.toMatchObject(nothing)
  })

  it('does not get to know of a task that they could not open', async () => {
    const { threadId, taskId } = await addThread([support.departmentId ?? null], {
      status: 'working',
    })
    // The thread went on through another department with a task from before.
    await inCompany((tx) =>
      tx.insert(mailThreadDepartment).values({ threadId, departmentId: sales.departmentId ?? '' }),
    )
    expect((await cardOf(threadId, nuria)).taskId).toBe(taskId)
    expect((await cardOf(threadId, ivan)).taskId).toBeNull()
  })
})

it('the list goes from what has moved last, a page at a time, and by department', async () => {
  const all = await idsFor(marta)
  const moved = (await listFor(marta)).threads.map(({ lastMessageAt }) => lastMessageAt)
  expect(moved).toEqual(moved.toSorted().toReversed())
  const seen: string[] = []
  let cursor: string | undefined
  do {
    const page = await listFor(marta, { limit: 2, ...(cursor && { cursor }) })
    seen.push(...page.threads.map(({ id }) => id))
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  expect(seen).toEqual(all)
  expect(new Set(seen).size).toBe(all.length)

  const ofSales = await idsFor(marta, { departmentId: sales.departmentId ?? '' })
  expect(ofSales.toSorted()).toEqual((await idsFor(ivan)).toSorted())
  // Asking for a department does not open it.
  const ofSupport = await idsFor(ivan, { departmentId: support.departmentId ?? '' })
  for (const id of ofSupport) expect(await idsFor(ivan)).toContain(id)
  expect(await idsFor(marta, { departmentId: 'no-es-nada' })).toEqual([])
  await expect(listFor(marta, { cursor: 'nada' })).rejects.toMatchObject({ code: 'invalid' })
})

it('what was written is there to the letter, with what has to be known before reading it', async () => {
  const { threadId, email, actionId, outboxId } = await addThread([support.departmentId ?? null], {
    status: 'done',
    answer: 'sent',
    givesOrders: true,
  })
  const { thread, messages } = await readThread(nuria, threadId, facts)
  expect(thread).toMatchObject({
    subject: 'Aire para la oficina',
    client: { name: 'Inés Vidal', email },
    messageCount: 2,
  })
  expect(messages).toMatchObject([
    {
      direction: 'in',
      from: { name: 'Inés Vidal', email },
      text: 'El aire no enfría.',
      attachments: [{ name: 'foto.jpg', bytes: 1200 }],
      warnings: ['Intenta dar órdenes al agente.', ELSEWHERE],
    },
    {
      direction: 'out',
      to: { name: 'Inés Vidal', email },
      agent: { id: support.id, name: support.name },
      approvalId: actionId,
      outgoingId: outboxId,
      status: 'sent',
    },
  ])
  // And of one that nobody answers, why.
  const automatic = await addThread([support.departmentId ?? null])
  const [message] = (await readThread(nuria, automatic.threadId, facts)).messages
  expect(message).toMatchObject({ warnings: [ELSEWHERE, 'Lo ha enviado una máquina.'] })
})

describe('who has to do something now', () => {
  type How = Parameters<typeof addThread>[1]
  it.each<[string, How, MailThreadCard['waitingFor']]>([
    ['an agent has it', { status: 'working' }, 'agent'],
    ['somebody has to let the answer go', { status: 'waiting_approval' }, 'approval'],
    ['somebody has been asked', { status: 'waiting_person' }, 'person'],
    ['nobody goes on with it', { status: 'stuck' }, 'person'],
    ['it has run out of money', { status: 'budget_stopped' }, 'person'],
    ['the work goes on behind the answer', { status: 'working', answer: 'sent' }, 'agent'],
    ['the answer did not leave', { status: 'done', answer: 'failed' }, 'person'],
    ['nobody knows whether it got there', { status: 'working', answer: 'doubtful' }, 'person'],
    [
      'they have been asked for something',
      { status: 'done', answer: 'sent', missing: ['La dirección'] },
      'client',
    ],
    ['they have all that they had asked for', { status: 'done', answer: 'sent' }, 'nobody'],
    [
      'what they had been asked did not leave, because somebody said so',
      { status: 'done', answer: 'discarded', missing: ['La dirección'] },
      'nobody',
    ],
    ['nobody answers it', {}, 'nobody'],
  ])('%s', async (_what, how, who) => {
    const { threadId } = await addThread([support.departmentId ?? null], how)
    expect((await cardOf(threadId)).waitingFor).toBe(who)
  })
})
