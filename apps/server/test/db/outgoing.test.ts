import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { ensureOrganization } from '../../src/db/index.ts'
import { messageIdOf, tryToSend } from '../../src/outbox/attempt.ts'
import { companyBox, type OutgoingBox } from '../../src/outbox/box.ts'
import {
  discardOutgoing,
  enqueueAccountMail,
  enqueueOutgoing,
  type Hold,
  resolveOutgoing,
  wakeOutgoing,
} from '../../src/outbox/index.ts'
import { CUT_BEFORE_LEAVING, type Delivery, type MailPort } from '../../src/ports/mail.ts'
import { createSimulatedMail, type Planned } from '../../src/ports/simulated-mail.ts'
import type { WorkerOptions } from '../../src/worker/index.ts'
import { addAction } from './actions.ts'
import { ASKS_FOR_THE_TURN, openBench } from './bench.ts'
import type { TestDatabase } from './harness.ts'
import { openProxy } from './proxy.ts'
import { addTask } from './work.ts'

const bench = openBench([])
const { ours, theirs, rest, cut } = bench
const complaints = vi.spyOn(console, 'error').mockImplementation(() => {})
const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {})
const saidIn = ({ mock }: typeof complaints) => mock.calls.flat().join('\n')

let test: TestDatabase
let admin: pg.Client
const mail = createSimulatedMail()
/** What has to wait, by what holds it back: its action or, if it comes from none, its id. */
const held = new Map<string, string | (() => Promise<string>)>()
const hold: Hold = async (_tx, { id, actionId }) => {
  const why = held.get(actionId ?? id) ?? null
  return typeof why === 'function' ? why() : why
}
const work = (options: Partial<WorkerOptions> = {}) => bench.work({ mail, hold, ...options })

beforeAll(async () => {
  ;({ test, admin } = await bench.open())
  await work()
})
afterEach(() => {
  complaints.mockClear()
  warnings.mockClear()
  mail.remembers = true
})
afterAll(bench.close)

const messageFor = (key: string) => ({
  kind: 'mail' as const,
  to: `${key.replaceAll(' ', '-')}@prueba.example`,
  subject: `Sobre ${key}`,
  text: `Lo que dice ${key}`,
  html: `<p>Lo que dice ${key}</p>`,
})
const write = (
  key: string,
  { orgId = ours, actionId }: { orgId?: string; actionId?: string } = {},
) => test.database.withOrg(orgId, (tx) => enqueueOutgoing(tx, key, messageFor(key), { actionId }))
/** One for a mail to come from: what it is about is the business of others. */
const newAction = (orgId = ours) =>
  test.database.withOrg(orgId, async (tx) => addAction(tx, { taskId: await addTask(tx) }))
const wake = (orgId = ours) => test.database.withOrg(orgId, wakeOutgoing)
const plan = (key: string, next: Planned) => mail.plan(messageFor(key).to, next)
const inbox = (key: string) => mail.inbox.filter(({ to }) => to === messageFor(key).to)
const rowOf = async (key: string, table = 'outbox') => {
  const { rows } = await admin.query(
    `SELECT id, status, attempts, detail, message, sent_at IS NOT NULL AS "isSent",
            extract(epoch FROM not_before - now())::float AS "delaySeconds"
     FROM ${table} WHERE idempotency_key = $1`,
    [key],
  )
  return rows[0]
}
const settled = (key: string, status: string, table?: string) =>
  expect.poll(() => rowOf(key, table)).toMatchObject({ status })
const DELIVERED = { outcome: 'delivered' } as const
const POSTPONED = { outcome: 'postponed', reason: 'Ahora no lo aceptan.' } as const
const UNKNOWN = { outcome: 'unknown' } as const

/** One of an action, that is already being sent and takes as long as the test says. */
async function writeSlowly(key: string, delivery?: Delivery) {
  const slow = slowly(delivery)
  const actionId = await newAction()
  plan(key, slow.send)
  await write(key, { actionId })
  await slow.begun
  return { ...slow, actionId }
}

/** For a mail that takes as long as the test says. */
function slowly(delivery: Delivery = DELIVERED) {
  const begun = Promise.withResolvers<void>()
  const end = Promise.withResolvers<Delivery>()
  const send = () => {
    begun.resolve()
    return end.promise
  }
  return { send, begun: begun.promise, end: () => end.resolve(delivery) }
}

describe('what a company sends', () => {
  it('leaves as soon as it is saved, once, and not at all if it is undone', async () => {
    const halfWay = test.database.withOrg(ours, async (tx) => {
      await enqueueOutgoing(tx, 'undone', messageFor('undone'))
      throw new Error('la acción falla')
    })
    await expect(halfWay).rejects.toThrow('la acción falla')
    expect(await write('saved')).toBe(true)
    await settled('saved', 'sent')
    expect(await write('saved')).toBe(false)
    await write('after both')
    await settled('after both', 'sent')

    const { id, ...row } = await rowOf('saved')
    const { kind: _, ...content } = messageFor('saved')
    expect(row).toMatchObject({ attempts: 1, detail: null, isSent: true, message: content })
    expect(inbox('saved')).toEqual([{ ...content, messageId: `<${id}@parlix-office.example>` }])
    expect(inbox('undone')).toEqual([])
  })

  it('is tried again a while later if they cannot take it now', async () => {
    plan('later', POSTPONED)
    await write('later')
    const waiting = { status: 'pending', attempts: 1, detail: POSTPONED.reason }
    await expect.poll(() => rowOf('later')).toMatchObject(waiting)
    expect((await rowOf('later')).delaySeconds).toBeGreaterThan(0)
    const postpone = async (interval: string) => {
      const change =
        "UPDATE outbox SET not_before = now() + $1::interval WHERE idempotency_key = 'later'"
      await admin.query(change, [interval])
      await wake()
    }
    // However much anybody looks, it does not leave before it is time.
    await postpone('1 hour')
    await write('meanwhile')
    await settled('meanwhile', 'sent')
    expect(inbox('later')).toEqual([])
    // Then it leaves by itself.
    await postpone('0.3 s')
    await settled('later', 'sent')
    expect(await rowOf('later')).toMatchObject({ attempts: 2, detail: null })
    expect(inbox('later')).toHaveLength(1)
  })

  it('has failed, and says why, when there is no point in going on', async () => {
    plan('unwanted', { outcome: 'refused', reason: 'No existe.' })
    await write('unwanted')
    await settled('unwanted', 'failed')
    expect(await rowOf('unwanted')).toMatchObject({ attempts: 1, detail: 'No existe.' })

    plan('unlucky', POSTPONED)
    await admin.query(
      `INSERT INTO outbox (org_id, idempotency_key, message, attempts) VALUES ($1, 'unlucky', $2, 7)`,
      [ours, messageFor('unlucky')],
    )
    await settled('unlucky', 'failed')
    const detail = 'Ahora no lo aceptan. Se ha intentado 8 veces.'
    expect(await rowOf('unlucky')).toMatchObject({ attempts: 8, detail })

    await wake()
    await write('after the failures')
    await settled('after the failures', 'sent')
    for (const key of ['unwanted', 'unlucky']) expect(inbox(key), key).toEqual([])
  })

  it('leaves in small groups, and no company waits for those of another', async () => {
    const keys = Array.from({ length: 6 }, (_, i) => `one of many ${i}`)
    const slow = keys.map((key) => {
      const one = slowly()
      plan(key, one.send)
      return one
    })
    await test.database.withOrg(ours, async (tx) => {
      for (const key of keys) await enqueueOutgoing(tx, key, messageFor(key))
    })
    await Promise.all(slow.slice(0, 4).map(({ begun }) => begun))
    await write('of the others', { orgId: theirs })
    await settled('of the others', 'sent')
    const statuses = async () =>
      (await Promise.all(keys.map((key) => rowOf(key)))).map((r) => r.status)
    const [out, waiting] = [Array(4).fill('sending'), Array(2).fill('pending')]
    expect(await statuses()).toEqual([...out, ...waiting])
    for (const { end } of slow) end()
    for (const key of keys) await settled(key, 'sent')
    for (const key of keys) expect(inbox(key), key).toHaveLength(1)
  })

  it('is written down as sent although Postgres is cut meanwhile, and does not leave again', async () => {
    const slow = slowly()
    plan('through a cut', slow.send)
    await write('through a cut')
    await slow.begun
    await cut("usename = 'parlix_app'")
    slow.end()
    await settled('through a cut', 'sent')
    expect(await rowOf('through a cut')).toMatchObject({ attempts: 1 })
    expect(inbox('through a cut')).toHaveLength(1)
  })
})

describe('one that was cut half way', () => {
  it('has been sent if it got there', async () => {
    plan('unheard', 'unheard')
    await write('unheard')
    await settled('unheard', 'sent')
    expect(inbox('unheard')).toHaveLength(1)
  })

  it('is sent again if it is certain that it did not get there', async () => {
    plan('cut', UNKNOWN)
    await write('cut')
    const detail = 'Se cortó antes de que saliera.'
    await expect.poll(() => rowOf('cut')).toMatchObject({ status: 'pending', detail })
    await admin.query("UPDATE outbox SET not_before = NULL WHERE idempotency_key = 'cut'")
    await wake()
    await settled('cut', 'sent')
    expect(inbox('cut')).toHaveLength(1)
  })

  it('is left for a person if there is no way to tell, and nobody sends it again', async () => {
    plan('who knows', UNKNOWN)
    mail.remembers = false
    await write('who knows')
    await settled('who knows', 'doubtful')
    expect((await rowOf('who knows')).detail).toMatch(/no hay forma de saber/)
    await wake()
    await write('after the doubt')
    await settled('after the doubt', 'sent')
    expect(await rowOf('who knows')).toMatchObject({ status: 'doubtful', attempts: 1 })
    expect(inbox('who knows')).toEqual([])
  })
})

describe('what a person decides', () => {
  const resolve = (id: string, outcome: 'sent' | 'retry' | 'discard', orgId = ours) =>
    test.database.withOrg(orgId, (tx) => resolveOutgoing(tx, id, outcome))

  it('is what counts, for what nobody else can settle', async () => {
    const [arrived, lost, unneeded, unwanted] = ['arrived', 'lost', 'unneeded', 'unwanted by them']
    const ids: Record<string, string> = {}
    mail.remembers = false
    for (const key of [arrived, lost, unneeded]) plan(key, UNKNOWN)
    plan(unwanted, { outcome: 'refused', reason: 'Está lleno.' })
    for (const key of [arrived, lost, unneeded, unwanted]) {
      await write(key)
      await settled(key, key === unwanted ? 'failed' : 'doubtful')
      ids[key] = (await rowOf(key)).id
    }
    const idOf = (key: string) => ids[key] ?? ''

    expect(await resolve(idOf(arrived), 'sent', theirs)).toBe(false)
    expect(await resolve(idOf(arrived), 'sent')).toBe(true)
    expect(await rowOf(arrived)).toMatchObject({ status: 'sent', isSent: true, detail: null })
    expect(await resolve(idOf(unneeded), 'discard')).toBe(true)
    for (const key of [lost, unwanted]) expect(await resolve(idOf(key), 'retry')).toBe(true)
    for (const key of [lost, unwanted]) await settled(key, 'sent')
    expect(await rowOf(lost)).toMatchObject({ attempts: 2, detail: null })
    expect(await rowOf(unneeded)).toMatchObject({ status: 'discarded' })
    const numbers = [arrived, unneeded, lost, unwanted].map((key) => inbox(key).length)
    expect(numbers).toEqual([0, 0, 1, 1])
    // It is settled: nobody decides twice.
    for (const id of Object.values(ids)) expect(await resolve(id, 'retry')).toBe(false)
  })
})

describe('what has to wait', () => {
  it('does not leave until nothing holds it back', async () => {
    const actionId = await newAction()
    held.set(actionId, 'El agente está parado.')
    await write('held', { actionId })
    await write('of another action', { actionId: await newAction() })
    await write('of none')
    for (const key of ['of another action', 'of none']) await settled(key, 'sent')
    const waiting = { status: 'pending', attempts: 0, detail: 'El agente está parado.' }
    await expect.poll(() => rowOf('held')).toMatchObject(waiting)
    held.delete(actionId)
    await wake()
    await settled('held', 'sent')
    expect(await rowOf('held')).toMatchObject({ detail: null })
    expect(inbox('held')).toHaveLength(1)
  })

  it('is asked about again before each try', async () => {
    const actionId = await newAction()
    plan('stopped later', POSTPONED)
    await write('stopped later', { actionId })
    await expect.poll(() => rowOf('stopped later')).toMatchObject({ attempts: 1 })
    held.set(actionId, 'El agente está parado.')
    await admin.query("UPDATE outbox SET not_before = NULL WHERE idempotency_key = 'stopped later'")
    await wake()
    const waiting = { status: 'pending', attempts: 1, detail: 'El agente está parado.' }
    await expect.poll(() => rowOf('stopped later')).toMatchObject(waiting)
  })

  it('is not forgotten if what held it back is over while somebody was asking', async () => {
    const actionId = await newAction()
    const asking = Promise.withResolvers<void>()
    const answer = Promise.withResolvers<string>()
    held.set(actionId, async () => {
      asking.resolve()
      return answer.promise
    })
    await write('just in time', { actionId })
    await asking.promise
    held.delete(actionId)
    await wake()
    // The notice of this one comes later: by now, that one has been heard.
    await write('right after')
    await settled('right after', 'sent')
    answer.resolve('El agente estaba parado.')
    await settled('just in time', 'sent')
  })

  it('is asked about once more right before its last word, and that try does not count', async () => {
    const { actionId, end } = await writeSlowly('stopped half way')
    expect(await rowOf('stopped half way')).toMatchObject({ status: 'sending', attempts: 1 })
    held.set(actionId, 'El agente está parado.')
    end()
    await settled('stopped half way', 'pending')
    expect(await rowOf('stopped half way')).toMatchObject({
      attempts: 0,
      detail: 'El agente está parado.',
      // Nobody is waiting for its time to come: it waits for whoever stopped it.
      delaySeconds: null,
    })
    expect(inbox('stopped half way')).toEqual([])
    held.delete(actionId)
    await wake()
    await settled('stopped half way', 'sent')
    expect(await rowOf('stopped half way')).toMatchObject({ attempts: 1, detail: null })
    expect(inbox('stopped half way')).toHaveLength(1)
  })

  it('is not forgotten if what held it back is over right before its last word is written down', async () => {
    const { actionId, end } = await writeSlowly('let go at the last moment')
    held.set(actionId, async () => {
      held.delete(actionId)
      await wake()
      // The notice of this one comes later: by now, that one has been heard.
      await write('right behind it')
      await settled('right behind it', 'sent')
      return 'El agente está parado.'
    })
    end()
    await settled('let go at the last moment', 'sent')
    expect(inbox('let go at the last moment')).toHaveLength(1)
  })

  it('says that it was cancelled if it was stopped as well', async () => {
    const { actionId, end } = await writeSlowly('stopped and cancelled')
    held.set(actionId, 'El agente está parado.')
    await test.database.withOrg(ours, (tx) => discardOutgoing(tx, [actionId]))
    end()
    await settled('stopped and cancelled', 'discarded')
    expect(inbox('stopped and cancelled')).toEqual([])
  })

  it('nor does it leave while nobody can tell', async () => {
    const actionId = await newAction()
    held.set(actionId, () => Promise.reject(new TypeError('no se puede mirar')))
    await write('who can tell', { actionId })
    await expect.poll(() => saidIn(complaints)).toMatch(/No se ha podido .* envío .*: TypeError/)
    expect(await rowOf('who can tell')).toMatchObject({ status: 'pending', attempts: 0 })
    held.delete(actionId)
    await wake()
    await settled('who can tell', 'sent')
    expect(inbox('who can tell')).toHaveLength(1)
  })
})

describe('what nobody wants any more, because its task has been cancelled', () => {
  const CANCELLED = { status: 'discarded', detail: 'Se canceló antes de que saliera.' }
  const cancel = (actionIds: string[], orgId = ours) =>
    test.database.withOrg(orgId, (tx) => discardOutgoing(tx, actionIds))

  it('does not leave if it was waiting, for whatever reason, and what others want does', async () => {
    const [stopped, unlucky] = [await newAction(), await newAction()]
    const [unwanted, wanted] = [await newAction(), await newAction()]
    held.set(stopped, 'El agente está parado.')
    await write('cancelled while held', { actionId: stopped })
    plan('cancelled while waiting', POSTPONED)
    await write('cancelled while waiting', { actionId: unlucky })
    plan('cancelled after failing', { outcome: 'refused', reason: 'No existe.' })
    await write('cancelled after failing', { actionId: unwanted })
    held.set(wanted, 'El agente está parado.')
    await write('still wanted', { actionId: wanted })
    await expect
      .poll(() => rowOf('cancelled while held'))
      .toMatchObject({ detail: 'El agente está parado.' })
    await expect.poll(() => rowOf('cancelled while waiting')).toMatchObject({ attempts: 1 })
    await settled('cancelled after failing', 'failed')

    const all = [stopped, unlucky, unwanted]
    await cancel(all, theirs)
    expect(await rowOf('cancelled while held')).toMatchObject({ status: 'pending' })
    await cancel(all)
    for (const id of [stopped, wanted]) held.delete(id)
    await admin.query('UPDATE outbox SET not_before = NULL')
    await wake()
    await settled('still wanted', 'sent')
    for (const key of ['held', 'waiting'].map((when) => `cancelled while ${when}`)) {
      expect(await rowOf(key), key).toMatchObject(CANCELLED)
      expect(inbox(key), key).toEqual([])
    }
    // Nor does anybody send it again by hand.
    const { id, ...failed } = await rowOf('cancelled after failing')
    expect(failed).toMatchObject(CANCELLED)
    expect(await test.database.withOrg(ours, (tx) => resolveOutgoing(tx, id, 'retry'))).toBe(false)
  })

  it('goes on saying what is known of it if it had left, or if nobody knew', async () => {
    const [left, unclear, waiting] = [await newAction(), await newAction(), await newAction()]
    await write('had left', { actionId: left })
    await settled('had left', 'sent')
    mail.remembers = false
    plan('was unclear', UNKNOWN)
    await write('was unclear', { actionId: unclear })
    await settled('was unclear', 'doubtful')
    held.set(waiting, 'El agente está parado.')
    await write('was waiting', { actionId: waiting })
    const before = await rowOf('was unclear')
    await cancel([left, unclear, waiting])
    expect(await rowOf('had left')).toMatchObject({ status: 'sent', isSent: true, detail: null })
    expect(await rowOf('was unclear')).toEqual(before)
    expect(await rowOf('was waiting')).toMatchObject(CANCELLED)
  })

  it('is not cancelled if what cancels it is not saved', async () => {
    const actionId = await newAction()
    held.set(actionId, 'El agente está parado.')
    await write('not cancelled after all', { actionId })
    const halfWay = test.database.withOrg(ours, async (tx) => {
      await discardOutgoing(tx, [actionId])
      throw new Error('no se cancela')
    })
    await expect(halfWay).rejects.toThrow('no se cancela')
    held.delete(actionId)
    await wake()
    await settled('not cancelled after all', 'sent')
  })

  it('stops half way if it was being sent, before its last word', async () => {
    const { actionId, end } = await writeSlowly('cancelled half way')
    await cancel([actionId])
    // Nobody knows yet whether it is on time.
    expect(await rowOf('cancelled half way')).toMatchObject({ status: 'sending' })
    end()
    await settled('cancelled half way', 'discarded')
    expect(await rowOf('cancelled half way')).toMatchObject({ ...CANCELLED, attempts: 1 })
    expect(inbox('cancelled half way')).toEqual([])
  })

  it.each<[string, Delivery]>([
    ['they could not take it', POSTPONED],
    ['they did not want it', { outcome: 'refused', reason: 'No existe.' }],
  ])('is not tried again if it was being sent and %s', async (what, delivery) => {
    const { actionId, end } = await writeSlowly(what, delivery)
    await cancel([actionId])
    end()
    await settled(what, 'discarded')
    await admin.query('UPDATE outbox SET not_before = NULL WHERE idempotency_key = $1', [what])
    await wake()
    await write(`after ${what}`)
    await settled(`after ${what}`, 'sent')
    expect(await rowOf(what)).toMatchObject({ ...CANCELLED, attempts: 1 })
    expect(inbox(what)).toEqual([])
  })

  it('is said to have left if it was already too late', async () => {
    const actionId = await newAction()
    const [isThere, tell] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    const send = mail.send.bind(mail)
    vi.spyOn(mail, 'send').mockImplementationOnce(async (letter, options) => {
      const delivery = await send(letter, options)
      isThere.resolve()
      await tell.promise
      return delivery
    })
    await write('cancelled too late', { actionId })
    await isThere.promise
    await cancel([actionId])
    tell.resolve()
    await settled('cancelled too late', 'sent')
    expect(await rowOf('cancelled too late')).toMatchObject({ isSent: true, detail: null })
    expect(inbox('cancelled too late')).toHaveLength(1)
  })

  it('is left for a person if nobody can tell whether it left, but not to be sent again', async () => {
    mail.remembers = false
    const { actionId, end } = await writeSlowly('cancelled in doubt', UNKNOWN)
    await cancel([actionId])
    end()
    await settled('cancelled in doubt', 'doubtful')
    const { id } = await rowOf('cancelled in doubt')
    const decide = (outcome: 'retry' | 'discard') =>
      test.database.withOrg(ours, (tx) => resolveOutgoing(tx, id, outcome))
    expect(await decide('retry')).toBe(false)
    expect(await decide('discard')).toBe(true)
    expect(inbox('cancelled in doubt')).toEqual([])
  })
})

describe('the mail of the accounts', () => {
  const link = (key: string) => enqueueAccountMail(test.accounts.db, key, messageFor(key))
  const EMPTY = { text: '', html: '' }

  it('leaves by the same way, and what it said is forgotten', async () => {
    expect(await link('link')).toBe(true)
    await settled('link', 'sent', 'auth.outbox')
    expect(inbox('link')).toMatchObject([{ text: messageFor('link').text }])
    expect((await rowOf('link', 'auth.outbox')).message).toEqual({
      ...messageFor('link'),
      ...EMPTY,
    })
    // It is still known that it is the same one, and that another one is not.
    expect(await link('link')).toBe(false)
    const other = { ...messageFor('link'), to: 'otra@prueba.example' }
    await expect(enqueueAccountMail(test.accounts.db, 'link', other)).rejects.toThrow(
      'otro contenido',
    )
  })

  it('is forgotten as well when it will never leave, but not while it may', async () => {
    plan('no such account', { outcome: 'refused', reason: 'No existe.' })
    await link('no such account')
    await settled('no such account', 'failed', 'auth.outbox')
    plan('lost link', UNKNOWN)
    mail.remembers = false
    await link('lost link')
    await settled('lost link', 'doubtful', 'auth.outbox')
    for (const key of ['no such account', 'lost link']) {
      expect((await rowOf(key, 'auth.outbox')).message, key).toMatchObject(EMPTY)
    }
    plan('patient', POSTPONED)
    await link('patient')
    await expect
      .poll(() => rowOf('patient', 'auth.outbox'))
      .toMatchObject({ status: 'pending', attempts: 1, message: messageFor('patient') })
  })

  it('does not leave once its link is no good any more', async () => {
    await admin.query(
      `INSERT INTO auth.outbox (idempotency_key, message, created_at)
       VALUES ('too late', $1, now() - interval '61 minutes'), ('in time', $2, now() - interval '59 minutes')`,
      [messageFor('too late'), messageFor('in time')],
    )
    await settled('in time', 'sent', 'auth.outbox')
    expect(await rowOf('too late', 'auth.outbox')).toMatchObject({ status: 'pending', attempts: 0 })
    expect(inbox('too late')).toEqual([])
  })
})

describe('when the worker is over', () => {
  it('finishes what it was sending, and begins nothing else', async () => {
    const slow = slowly()
    plan('almost there', slow.send)
    await write('almost there')
    await slow.begun
    const stopped = rest()
    await write('for the next one')
    slow.end()
    await stopped
    expect(await rowOf('almost there')).toMatchObject({ status: 'sent' })
    expect(await rowOf('for the next one')).toMatchObject({ status: 'pending', attempts: 0 })
    await work()
    await settled('for the next one', 'sent')
    for (const key of ['almost there', 'for the next one']) expect(inbox(key), key).toHaveLength(1)
  })

  it('leaves to the next one whatever takes too long, and that one finds out how it went', async () => {
    await rest()
    await work({ graceMs: 0 })
    const slow = slowly()
    plan('half way', slow.send)
    await write('half way')
    await slow.begun
    await rest()
    // However it ends, by now it neither sends anything nor writes it down.
    slow.end()
    expect(await rowOf('half way')).toMatchObject({ status: 'sending', attempts: 1 })
    const { rows } = await admin.query(
      `INSERT INTO outbox (org_id, idempotency_key, message, status, attempts, attempted_at)
       VALUES ($1, 'got there', $2, 'sending', 1, now()) RETURNING id`,
      [ours, messageFor('got there')],
    )
    mail.inbox.push({ ...messageFor('got there'), messageId: messageIdOf(rows[0].id) })

    await work()
    await settled('half way', 'sent')
    await settled('got there', 'sent')
    expect(await rowOf('half way')).toMatchObject({ attempts: 2 })
    expect(await rowOf('got there')).toMatchObject({ attempts: 1 })
    for (const key of ['half way', 'got there']) expect(inbox(key), key).toHaveLength(1)
  })

  it('sends nothing from when it loses its turn, although it does not know yet', async () => {
    const proxy = await openProxy(test.config)
    await rest()
    await work({ config: { ...test.config, port: proxy.port }, checkEveryMs: 3000 })
    const slow = slowly()
    plan('about to leave', slow.send)
    await write('about to leave')
    await slow.begun
    expect(proxy.kill(ASKS_FOR_THE_TURN)).toBe(1)
    const next = await test.connect('dbos')
    await next.query("SELECT pg_advisory_lock(hashtext('parlix-office:worker'))")
    slow.end()
    await expect.poll(() => saidIn(warnings)).toContain('ha perdido su turno')
    expect(inbox('about to leave')).toEqual([])
    expect(await rowOf('about to leave')).toMatchObject({ status: 'sending', attempts: 1 })

    await next.end()
    await settled('about to leave', 'sent')
    expect(inbox('about to leave')).toHaveLength(1)
    await rest()
    await proxy.close()
  })
})

describe('two that are sure that it is their turn', () => {
  const surely = { mail, over: new AbortController().signal, check: async () => {} }
  const box = () => companyBox(test.database, ours)
  const tryIt = (id: string) => tryToSend(box(), id, surely)
  /** The outbox, and what happens each time that something has been asked there, from the first one. */
  const whenAsked = (then: (times: number) => void): OutgoingBox => {
    let times = 0
    const { within, ...rest } = box()
    return {
      ...rest,
      async within(fn) {
        const answer = await within(fn)
        then(++times)
        return answer
      },
    }
  }
  beforeAll(rest)

  it('do not write over each other, so it does not leave again', async () => {
    const [first, second] = [slowly(POSTPONED), slowly()]
    plan('in two hands', first.send)
    plan('in two hands', second.send)
    await write('in two hands')
    const { id } = await rowOf('in two hands')
    const late = tryIt(id)
    await first.begun
    // The second one finds it half way, sees that it did not get there and tries again.
    expect(await tryIt(id)).toBe(0)
    const next = tryIt(id)
    await second.begun
    first.end()
    await late
    expect(await rowOf('in two hands')).toMatchObject({ status: 'sending', attempts: 2 })
    second.end()
    expect(await next).toBe(null)
    expect(await rowOf('in two hands')).toMatchObject({ status: 'sent', attempts: 2 })
    expect(inbox('in two hands')).toHaveLength(1)
  })

  it('leave for a person what one of them could not settle', async () => {
    const slow = slowly(POSTPONED)
    plan('too late to tell', slow.send)
    await write('too late to tell')
    const { id } = await rowOf('too late to tell')
    const late = tryIt(id)
    await slow.begun
    mail.remembers = false
    await tryIt(id)
    slow.end()
    await late
    expect(await rowOf('too late to tell')).toMatchObject({ status: 'doubtful', attempts: 1 })
  })

  it('do not take it at once', async () => {
    const [asked, answer] = [vi.fn(), Promise.withResolvers<null>()]
    const slowBox = companyBox(test.database, ours, async () => {
      asked()
      return answer.promise
    })
    await write('taken once')
    const { id } = await rowOf('taken once')
    const both = [tryToSend(slowBox, id, surely), tryToSend(slowBox, id, surely)]
    await expect.poll(bench.blocked).toBe(1)
    expect(asked).toHaveBeenCalledOnce()
    answer.resolve(null)
    await Promise.all(both)
    // By the one that took it, and no other: when it takes it and right before its last word.
    expect(asked).toHaveBeenCalledTimes(2)
    expect(await rowOf('taken once')).toMatchObject({ attempts: 1 })
  })

  // The other one has it by then, and may be sending it as well.
  it('make sure of their turn after everything else, with only the last word left', async () => {
    let isLost = false
    const losing = whenAsked((times) => {
      // First it is taken, and then it is asked whether anybody has cancelled it.
      if (times === 2) isLost = true
    })
    const check = async () => {
      if (isLost) throw new Error('Ya no es su turno')
    }
    await write('lost while asking')
    await tryToSend(losing, (await rowOf('lost while asking')).id, { ...surely, check })
    expect(isLost).toBe(true)
    expect(inbox('lost while asking')).toEqual([])
  })

  it('say so if it left when another one had already settled it', async () => {
    const slow = slowly()
    plan('settled by another', slow.send)
    await write('settled by another')
    const { id } = await rowOf('settled by another')
    const late = tryIt(id)
    await slow.begun
    // This one sees that it did not get there.
    expect(await tryIt(id)).toBe(0)
    slow.end()
    await late
    expect(inbox('settled by another')).toHaveLength(1)
    expect(saidIn(warnings)).toContain(`El envío ${id} ha salido`)
  })

  it('say so if it left when they could no longer write it down', async () => {
    const lost = new AbortController()
    const losing: MailPort = {
      ...mail,
      async send(_letter, { confirm }) {
        await confirm()
        lost.abort()
        return DELIVERED
      },
    }
    await write('left too late')
    const { id } = await rowOf('left too late')
    const late = tryToSend(box(), id, { ...surely, mail: losing, over: lost.signal })
    await expect(late).rejects.toThrow()
    expect(await rowOf('left too late')).toMatchObject({ status: 'sending' })
    expect(saidIn(warnings)).toContain(`El envío ${id} ha salido`)
  })

  it('say nothing if it was saved and only the answer was lost', async () => {
    const deaf = whenAsked((times) => {
      if (times === 3) throw Object.assign(new pg.DatabaseError('', 0, 'error'), { code: '57P01' })
    })
    await write('saved without hearing')
    await tryToSend(deaf, (await rowOf('saved without hearing')).id, surely)
    expect(await rowOf('saved without hearing')).toMatchObject({ status: 'sent', attempts: 1 })
    expect(inbox('saved without hearing')).toHaveLength(1)
    expect(saidIn(warnings)).toBe('')
  })

  it('ask again if Postgres is cut just before the last word', async () => {
    const cutOnce = whenAsked((times) => {
      if (times === 2) throw Object.assign(new pg.DatabaseError('', 0, 'error'), { code: '57P01' })
    })
    await write('cut while asking')
    await tryToSend(cutOnce, (await rowOf('cut while asking')).id, surely)
    expect(await rowOf('cut while asking')).toMatchObject({ status: 'sent', attempts: 1 })
    expect(inbox('cut while asking')).toHaveLength(1)
    expect(saidIn(warnings)).toBe('')
  })

  it('do not wait for ever for a server that never ends', async () => {
    const never: MailPort = {
      ...mail,
      send: (_letter, { signal }) =>
        new Promise((resolve) =>
          signal.addEventListener('abort', () => resolve(CUT_BEFORE_LEAVING), { once: true }),
        ),
    }
    await write('never ends')
    const { id } = await rowOf('never ends')
    expect(await tryToSend(box(), id, { ...surely, mail: never, tryMs: 100 })).toBe(5)
    expect(await rowOf('never ends')).toMatchObject({ status: 'pending', attempts: 1 })
  })

  it('wait longer each time, from seconds to an hour', async () => {
    const waited: (number | null)[] = []
    for (let attempts = 0; attempts < 8; attempts++) {
      const key = `after ${attempts}`
      plan(key, POSTPONED)
      await admin.query(
        'INSERT INTO outbox (org_id, idempotency_key, message, attempts) VALUES ($1, $2, $3, $4)',
        [ours, key, messageFor(key), attempts],
      )
      const seconds = await tryIt((await rowOf(key)).id)
      waited.push(seconds)
      // And that is what is saved, for whoever comes next.
      if (seconds) expect((await rowOf(key)).delaySeconds).toBeGreaterThan(seconds * 0.8 - 1)
    }
    expect(waited).toEqual([5, 30, 120, 600, 1800, 3600, 3600, null])
  })

  it('do not try before it is time, whenever they look', async () => {
    await admin.query(
      `INSERT INTO outbox (org_id, idempotency_key, message, attempts, not_before)
       VALUES ($1, 'not yet', $2, 3, now() + interval '1 minute')`,
      [ours, messageFor('not yet')],
    )
    expect(await tryIt((await rowOf('not yet')).id)).toBeGreaterThan(50)
    expect(await rowOf('not yet')).toMatchObject({ status: 'pending', attempts: 3 })
    expect(inbox('not yet')).toEqual([])
  })
})

it('looks everywhere from time to time, in case a notice got lost, and also at a new company', async () => {
  await rest()
  const newOne = randomUUID()
  await work({ lookEveryMs: 100 })
  await admin.query('ALTER TABLE outbox DISABLE TRIGGER announce')
  await admin.query('ALTER TABLE auth.outbox DISABLE TRIGGER announce')
  try {
    await ensureOrganization(test.config, { id: newOne, name: newOne, slug: newOne })
    await write('without a notice', { orgId: newOne })
    await enqueueAccountMail(test.accounts.db, 'nor this one', messageFor('nor this one'))
    await settled('without a notice', 'sent')
    await settled('nor this one', 'sent', 'auth.outbox')
  } finally {
    await admin.query('ALTER TABLE outbox ENABLE TRIGGER announce')
    await admin.query('ALTER TABLE auth.outbox ENABLE TRIGGER announce')
  }
})
