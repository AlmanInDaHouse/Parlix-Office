import type { OutgoingMail } from '@office/contracts/api'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { OrgContext } from '../../src/http/context.ts'
import { haltAgents } from '../../src/modules/agents/halts.ts'
import { agent } from '../../src/modules/agents/tables.ts'
import { actionsOfMail, readWaiting } from '../../src/modules/approvals/index.ts'
import { auditLog } from '../../src/modules/audit/tables.ts'
import { waitingInOutbox } from '../../src/modules/comms/index.ts'
import { listOutgoing, resolveMail } from '../../src/modules/comms/outgoing.ts'
import {
  resumeWork,
  tasksOfActions,
  tasksOfMails,
  waitingInTasks,
} from '../../src/modules/work/index.ts'
import { enqueueOutgoing, messageIdOf } from '../../src/outbox/index.ts'
import { type MailBench, openMailBench } from './mail-bench.ts'
import { door } from './waiting.ts'
import { agentCalled, eventsOf, personIn } from './work.ts'

// What does not get to whoever it is for (spec 302): it failed, nobody can tell, or nobody will ever let it leave. It
// is there for whoever can decide about it, with something to do about it, and whatever they decide leaves once.

const support = agentCalled('Agente de atención')
const facts = { actions: actionsOfMail, tasks: tasksOfMails }
const SUBJECT = 'Un asunto que es del cliente'
let bench: MailBench
let marta: OrgContext
/** Runs the department of whoever answers. */
let nuria: OrgContext
/** Runs another one. */
let ivan: OrgContext
/** Reads everything, and decides about nothing. */
let auditor: OrgContext
beforeAll(async () => {
  bench = await openMailBench({ waitsMs: [0] })
  const { database } = bench.test
  marta = bench.marta
  nuria = personIn(database, 'Nuria Campos', 'manager', { manages: [support.departmentId ?? ''] })
  const elsewhere = agentCalled('Agente de marketing').departmentId ?? ''
  ivan = personIn(database, 'Iván Peralta', 'manager', { manages: [elsewhere] })
  auditor = personIn(database, 'Olga Auditora', 'auditor')
})
afterAll(() => bench?.close())
beforeEach(() => {
  bench.mail.remembers = true
})
afterEach(async () => {
  bench.model(() => undefined)
  // The last one leaves without the agent.
  if (await isHere()) await stop(false)
})
const isHere = async () =>
  (await bench.inCompany((tx) => tx.select().from(agent).where(eq(agent.id, support.id)))).length >
  0

const stop = (halted: boolean, scope: 'agent' | 'organization' = 'agent') =>
  haltAgents(
    marta,
    {
      scope: scope === 'agent' ? { type: 'agent', id: support.id } : { type: 'organization' },
      halted,
      reason: null,
    },
    { resumeWork },
  )

let many = 0
const newClient = () => ({ name: 'Inés Vidal', email: `ines-${++many}@bandeja.example` })
type Client = ReturnType<typeof newClient>
const sentTo = ({ email }: Client) => bench.mail.inbox.filter(({ to }) => to === email)
const mailTo = async ({ email }: Client) => {
  const row = (await bench.outbox()).find(({ message }) => message.to === email)
  if (!row) throw new Error('No hay ninguna respuesta')
  return row
}
const statusTo = async (client: Client) => (await mailTo(client)).status

/** An answer that somebody has let go, and that goes however it is said to. */
async function answered(...how: Parameters<MailBench['mail']['plan']>[1][]) {
  const from = newClient()
  for (const one of how) bench.mail.plan(from.email, one)
  const messageId = bench.write({ from, subject: SUBJECT, text: 'El aire no enfría.' })
  const taskId = await bench.taskOf(messageId)
  await bench.until(taskId, 'waiting_approval')
  await bench.decide(taskId, 'approved')
  await bench.until(taskId, 'done')
  return { from, taskId }
}
const failed = async () => {
  const one = await answered({ outcome: 'refused', reason: 'El buzón está lleno.' })
  await expect.poll(() => statusTo(one.from)).toBe('failed')
  return { ...one, id: (await mailTo(one.from)).id }
}
const doubtful = async () => {
  bench.mail.remembers = false
  const one = await answered({ outcome: 'unknown' })
  await expect.poll(() => statusTo(one.from)).toBe('doubtful')
  return { ...one, id: (await mailTo(one.from)).id }
}
/** It had got there after all, and whoever keeps the mail can say so now. */
const turnsUp = async (from: Client) => {
  const { id, message } = await mailTo(from)
  const { kind: _, ...letter } = message
  bench.mail.inbox.push({ ...letter, messageId: messageIdOf(id) })
  bench.mail.remembers = true
}

const waitingFor = async (who: OrgContext) =>
  (
    await readWaiting(who, {
      tasks: tasksOfActions,
      others: [waitingInTasks, waitingInOutbox(facts)],
    })
  ).items.filter(({ kind }) => kind === 'outgoing_mail')
const isWaiting = async (who: OrgContext, id: string) =>
  (await waitingFor(who)).some((item) => item.id === id)
const listedFor = async (who: OrgContext): Promise<OutgoingMail[]> =>
  (await listOutgoing(who, { limit: 100 }, facts)).mails
const resolve = (who: OrgContext, id: string, outcome: 'sent' | 'retry' | 'discard') =>
  resolveMail(who, id, outcome, facts)
const auditOf = async (id: string) =>
  (await bench.inCompany((tx) => tx.select().from(auditLog))).filter(
    ({ subject }) => subject.id === id,
  )

describe('one that has failed', () => {
  it('waits for whoever can decide about it, and for nobody else', async () => {
    const { from, taskId, id } = await failed()
    expect(await waitingFor(marta)).toContainEqual({
      kind: 'outgoing_mail',
      id,
      title: 'No ha podido salir la respuesta a un cliente',
      detail: 'El buzón está lleno.',
      taskId,
      desk: { type: 'agent', id: support.id },
      since: expect.any(String),
      dueAt: null,
    })
    expect(await isWaiting(nuria, id)).toBe(true)
    for (const who of [ivan, auditor]) expect(await isWaiting(who, id)).toBe(false)
    // Whoever reads what the client wrote can see it, and no more than that.
    const isListed = async (who: OrgContext) => (await listedFor(who)).find((one) => one.id === id)
    expect(await isListed(nuria)).toMatchObject({
      to: from.email,
      subject: `Re: ${SUBJECT}`,
      status: 'failed',
      attempts: 1,
      detail: 'El buzón está lleno.',
      threadId: expect.any(String),
      sentAt: null,
    })
    expect(await isListed(auditor)).toMatchObject({ id })
    expect(await isListed(ivan)).toBeUndefined()
    await expect(resolve(auditor, id, 'discard')).rejects.toMatchObject({ code: 'forbidden' })
    // To whoever cannot see it, it is as if there were none.
    const nothing = { code: 'not_found', message: 'Ese envío no existe, o no puedes verlo.' }
    await expect(resolve(ivan, id, 'retry')).rejects.toMatchObject(nothing)
    await expect(resolve(ivan, support.id, 'retry')).rejects.toMatchObject(nothing)
    await expect(resolve(ivan, 'no-es-nada', 'retry')).rejects.toMatchObject(nothing)
    expect(await statusTo(from)).toBe('failed')
  })

  it('is sent again once, however many times and whoever says so', async () => {
    const { from, id } = await failed()
    const both = await Promise.allSettled([
      resolve(marta, id, 'retry'),
      resolve(nuria, id, 'retry'),
    ])
    expect(both.map(({ status }) => status).toSorted()).toEqual(['fulfilled', 'rejected'])
    const late = both.find(({ status }) => status === 'rejected')
    expect(late).toMatchObject({ reason: { code: 'conflict' } })
    await expect.poll(() => statusTo(from)).toBe('sent')
    await expect(resolve(marta, id, 'retry')).rejects.toMatchObject({ code: 'conflict' })
    expect(sentTo(from)).toHaveLength(1)
    expect(await isWaiting(marta, id)).toBe(false)
  })

  it('is not for whoever could decide when they asked, and no longer can when their turn comes', async () => {
    const { from, id } = await failed()
    const demoted: OrgContext = { ...nuria, again: async () => auditor }
    await expect(resolve(demoted, id, 'retry')).rejects.toMatchObject({ code: 'forbidden' })
    expect(await statusTo(from)).toBe('failed')
  })

  it('is left unsent if they say so, and stays written without what it was about', async () => {
    const { from, taskId, id } = await failed()
    expect(await resolve(nuria, id, 'discard')).toMatchObject({ id, status: 'discarded' })
    expect(await isWaiting(nuria, id)).toBe(false)
    await expect(resolve(nuria, id, 'retry')).rejects.toMatchObject({ code: 'conflict' })
    const entries = await auditOf(id)
    expect(entries).toMatchObject([
      {
        topic: 'mail',
        action: 'outgoing.discarded',
        text: 'ha dejado sin enviar la respuesta a un cliente',
        actor: { label: 'Nuria Campos' },
        departmentId: support.departmentId,
        taskId,
      },
    ])
    for (const word of [SUBJECT, from.email, from.name]) {
      expect(JSON.stringify(entries)).not.toContain(word)
    }
    expect(sentTo(from)).toEqual([])
  })
})

describe('one that nobody can tell whether it got there', () => {
  it('is taken for sent if they say so, and everybody gets to know', async () => {
    const { from, taskId, id } = await doubtful()
    expect(await waitingFor(nuria)).toContainEqual(
      expect.objectContaining({
        id,
        title: 'No se sabe si llegó la respuesta a un cliente',
        detail: expect.stringContaining('no hay forma de saber'),
      }),
    )
    expect(await resolve(nuria, id, 'sent')).toMatchObject({ status: 'sent', detail: null })
    await expect(resolve(nuria, id, 'sent')).rejects.toMatchObject({ code: 'conflict' })
    const told = (await eventsOf(bench.test.database, bench.orgId)).filter(
      (event) => event.type === 'mail.sent' && event.taskId === taskId,
    )
    expect(told).toMatchObject([{ data: { to: from.email } }])
    expect(sentTo(from)).toEqual([])
    expect(await isWaiting(nuria, id)).toBe(false)
  })

  it('leaves once if they say that it did not, and it had not', async () => {
    const { from, id } = await doubtful()
    await resolve(nuria, id, 'retry')
    await expect.poll(() => statusTo(from)).toBe('sent')
    expect(sentTo(from)).toHaveLength(1)
  })

  it('does not leave twice if they say that it did not, and it had', async () => {
    const { from, id } = await doubtful()
    await turnsUp(from)
    await resolve(nuria, id, 'retry')
    await expect.poll(() => statusTo(from)).toBe('sent')
    expect(sentTo(from)).toHaveLength(1)
  })
})

/** Let go, with its task over, and still waiting for its agent to be let go. */
async function heldBack() {
  const from = newClient()
  const messageId = bench.write({ from, subject: SUBJECT, text: 'El aire no enfría.' })
  const taskId = await bench.taskOf(messageId)
  await bench.until(taskId, 'waiting_approval')
  // Somebody stops everything once it has been left to be sent, and before it leaves.
  bench.mail.plan(from.email, async () => {
    await stop(true)
    return { outcome: 'postponed', reason: 'Ahora no lo aceptan.' }
  })
  await bench.decide(taskId, 'approved')
  await expect.poll(async () => (await mailTo(from)).attempts).toBe(1)
  await expect.poll(() => statusTo(from)).toBe('pending')
  return { from, taskId, id: (await mailTo(from)).id }
}
/** As if the time to try again had come. */
const isItsTurn = async (from: Client) => {
  const admin = await bench.test.connect('admin')
  await admin.query(`UPDATE outbox SET not_before = NULL WHERE message ->> 'to' = $1`, [from.email])
  await admin.end()
}

describe('one that nobody will ever let leave', () => {
  it('because of a stop, is there only once its task is over: until then, it is for whoever cancels that', async () => {
    const { opened, open } = door()
    bench.model(async ({ kind }) => {
      if (kind === 'plan') await opened
      return undefined
    })
    const from = newClient()
    const taskId = await bench.taskOf(
      bench.write({ from, subject: SUBJECT, text: 'El aire no enfría.' }),
    )
    await expect.poll(async () => (await bench.actionsOf(taskId)).length).toBe(1)
    bench.mail.plan(from.email, { outcome: 'postponed', reason: 'Ahora no lo aceptan.' })
    await bench.decide(taskId, 'approved')
    await expect.poll(async () => (await mailTo(from)).attempts).toBe(1)
    await stop(true)
    const { id } = await mailTo(from)
    expect(await isWaiting(nuria, id)).toBe(false)
    await expect(resolve(nuria, id, 'discard')).rejects.toMatchObject({
      code: 'conflict',
      message: 'Está esperando su turno, y sale solo.',
    })
    bench.model(() => undefined)
    open()
    await stop(false)
    await bench.until(taskId, 'done')
    await isItsTurn(from)
    await expect.poll(() => statusTo(from), { timeout: 15_000 }).toBe('sent')
  }, 30_000)

  it('because of a stop, can be left unsent, and letting its agent go does not send it', async () => {
    const { from, taskId, id } = await heldBack()
    await bench.until(taskId, 'done')
    expect(await waitingFor(nuria)).toContainEqual(
      expect.objectContaining({
        id,
        title: 'Está sin salir la respuesta a un cliente',
        detail: 'Lo retiene una parada. Saldrá cuando se quite, si antes no lo descartas.',
        desk: { type: 'agent', id: support.id },
      }),
    )
    // A stop is a stop: nobody goes round it with a single mail.
    await expect(resolve(marta, id, 'retry')).rejects.toMatchObject({
      code: 'conflict',
      message: expect.stringContaining('no sale hasta que se quite'),
    })
    await expect(resolve(marta, id, 'sent')).rejects.toMatchObject({ code: 'conflict' })
    expect(await resolve(nuria, id, 'discard')).toMatchObject({ status: 'discarded' })
    await stop(false)
    await isItsTurn(from)
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(await statusTo(from)).toBe('discarded')
    expect(sentTo(from)).toEqual([])
  })
})

it('an invitation is of whoever manages the accounts, and of nobody else', async () => {
  const to = 'persona-nueva@bandeja.example'
  bench.mail.plan(to, { outcome: 'refused', reason: 'No existe.' })
  await bench.inCompany((tx) =>
    enqueueOutgoing(tx, 'invitation:de-prueba', {
      kind: 'mail',
      to,
      subject: 'Te han invitado',
      text: 'https://parlix.example/invitacion/secreta',
      html: '<p>https://parlix.example/invitacion/secreta</p>',
    }),
  )
  const its = async () => (await bench.outbox()).find(({ message }) => message.to === to)
  await expect.poll(async () => (await its())?.status).toBe('failed')
  const id = (await its())?.id ?? ''
  expect(await waitingFor(marta)).toContainEqual(
    expect.objectContaining({ id, title: 'No ha podido salir una invitación', desk: null }),
  )
  for (const who of [nuria, ivan, auditor]) {
    expect(await isWaiting(who, id)).toBe(false)
    expect((await listedFor(who)).map((one) => one.id)).not.toContain(id)
    await expect(resolve(who, id, 'retry')).rejects.toMatchObject({ code: 'not_found' })
  }
  // Its link lets somebody in: that it is there is all that is told.
  expect(JSON.stringify(await listedFor(marta))).not.toContain('invitacion/secreta')
  await resolve(marta, id, 'retry')
  await expect.poll(async () => (await its())?.status).toBe('sent')
})

it('the list goes from the last one to the first, a page at a time, and by how they are', async () => {
  const all = (await listedFor(marta)).map(({ id }) => id)
  expect(all.length).toBeGreaterThan(3)
  const seen: string[] = []
  let cursor: string | undefined
  do {
    const page = await listOutgoing(marta, { limit: 2, ...(cursor && { cursor }) }, facts)
    seen.push(...page.mails.map(({ id }) => id))
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  expect(seen).toEqual(all)
  const { mails } = await listOutgoing(marta, { limit: 100, status: 'discarded' }, facts)
  expect(new Set(mails.map(({ status }) => status))).toEqual(new Set(['discarded']))
  await expect(listOutgoing(marta, { limit: 2, cursor: 'nada' }, facts)).rejects.toMatchObject({
    code: 'invalid',
  })
})

// The last one: nobody answers anybody after it.
it('what its agent, who is gone, had left to be sent leaves when a person says so, unless everything is stopped', async () => {
  const { from, id, taskId } = await heldBack()
  await bench.until(taskId, 'done')
  await bench.inCompany((tx) => tx.delete(agent).where(eq(agent.id, support.id)))
  await isItsTurn(from)
  expect(await waitingFor(nuria)).toContainEqual(
    expect.objectContaining({
      id,
      title: 'Está sin salir la respuesta a un cliente',
      detail: 'El agente que lo escribió ya no existe. Puedes enviarlo igualmente, o descartarlo.',
      desk: null,
    }),
  )
  await stop(true, 'organization')
  await resolve(nuria, id, 'retry')
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(await statusTo(from)).toBe('pending')
  expect(sentTo(from)).toEqual([])
  // Somebody can still think better of it.
  expect(await isWaiting(nuria, id)).toBe(true)
  await stop(false, 'organization')
  await expect.poll(() => statusTo(from)).toBe('sent')
  expect(sentTo(from)).toHaveLength(1)
})
