import { randomUUID } from 'node:crypto'
import { OutgoingStatus } from '@office/contracts/api'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { accountOutbox } from '../../src/accounts/tables.ts'
import { ensureOrganization } from '../../src/db/index.ts'
import {
  enqueueAccountMail,
  enqueueOutgoing,
  type OutgoingMessage,
} from '../../src/outbox/index.ts'
import { outbox } from '../../src/outbox/tables.ts'
import { addAction } from './actions.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { addTask } from './work.ts'

let test: TestDatabase
beforeAll(async () => {
  test = await createTestDatabase()
})
afterAll(() => test?.destroy())

const mail = (subject = 'Hola'): OutgoingMessage => ({
  kind: 'mail',
  to: 'ana@prueba.example',
  subject,
  text: 'Hola, Ana',
  html: '<p>Hola, Ana</p>',
})

async function newCompany() {
  const id = randomUUID()
  await ensureOrganization(test.config, { id, name: id, slug: id })
  return {
    newAction: () =>
      test.database.withOrg(id, async (tx) => addAction(tx, { taskId: await addTask(tx) })),
    send: (key: string, message = mail(), actionId?: string) =>
      test.database.withOrg(id, (tx) => enqueueOutgoing(tx, key, message, { actionId })),
    waiting: () => test.database.withOrg(id, (tx) => tx.select().from(outbox)),
    run: <T>(fn: Parameters<typeof test.database.withOrg<T>>[1]) => test.database.withOrg(id, fn),
  }
}

describe('enqueueOutgoing', () => {
  it('leaves the message waiting in the transaction of its action: undone together', async () => {
    const { run, send, waiting } = await newCompany()
    const halfWay = run(async (tx) => {
      await enqueueOutgoing(tx, 'aviso', mail())
      throw new Error('la acción falla')
    })
    await expect(halfWay).rejects.toThrow('la acción falla')
    expect(await waiting()).toEqual([])

    expect(await send('aviso')).toBe(true)
    expect(await waiting()).toMatchObject([
      { idempotencyKey: 'aviso', status: 'pending', message: mail(), actionId: null },
    ])
  })

  it('says which action it comes from, when it comes from one', async () => {
    const { newAction, send, waiting } = await newCompany()
    const actionId = await newAction()
    await send('respuesta', mail(), actionId)
    expect(await waiting()).toMatchObject([{ actionId, attempts: 0, detail: null }])
  })

  it('comes from an action that exists, and that is of the same company', async () => {
    const { send, waiting } = await newCompany()
    const nobodys = { cause: { code: '23503' } }
    await expect(send('de nadie', mail(), randomUUID())).rejects.toMatchObject(nobodys)
    const theirs = await (await newCompany()).newAction()
    await expect(send('de otra', mail(), theirs)).rejects.toMatchObject(nobodys)
    expect(await waiting()).toEqual([])
  })

  it('adds nothing when the same key comes again, one after another or at the same time', async () => {
    const { send, waiting } = await newCompany()
    const results = await Promise.all(Array.from({ length: 6 }, () => send('oferta-7')))
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(await send('oferta-7')).toBe(false)
    expect(await waiting()).toHaveLength(1)
  })

  it('refuses a used key with other content: one of the two would get lost in silence', async () => {
    const { send, waiting } = await newCompany()
    await send('oferta-7', mail('Tu oferta'))
    await expect(send('oferta-7', mail('Otra oferta'))).rejects.toThrow('oferta-7')
    expect(await waiting()).toMatchObject([{ message: { subject: 'Tu oferta' } }])
  })

  it('stays as it was written: a person may have approved exactly that', async () => {
    const { newAction, run, send, waiting } = await newCompany()
    const actionId = await newAction()
    await send('respuesta', mail(), actionId)
    const changes: Partial<typeof outbox.$inferInsert>[] = [
      { message: mail('Otra cosa') },
      { actionId: await newAction() },
      { actionId: null },
      { idempotencyKey: 'otra' },
    ]
    const denied = { cause: { code: '42501' } }
    for (const change of changes) {
      const changing = run((tx) => tx.update(outbox).set(change))
      await expect(changing, JSON.stringify(change)).rejects.toMatchObject(denied)
    }
    await expect(run((tx) => tx.delete(outbox))).rejects.toMatchObject(denied)
    expect(await waiting()).toMatchObject([{ message: mail(), actionId }])
  })

  it('keeps the keys of each company apart', async () => {
    const [a, b] = [await newCompany(), await newCompany()]
    expect([await a.send('misma'), await b.send('misma')]).toEqual([true, true])
  })

  it('knows the states a message can be in, and no other', async () => {
    const { run, send } = await newCompany()
    await send('estados')
    const { db } = test.accounts
    await enqueueAccountMail(db, 'estados', mail())
    const change = async (how: Partial<typeof outbox.$inferInsert>) => {
      await run((tx) => tx.update(outbox).set(how))
      await db.update(accountOutbox).set(how)
    }
    for (const status of OutgoingStatus.options) {
      const sentAt = status === 'sent' ? new Date() : null
      await change({ status, sentAt, detail: 'Lo que ha pasado.' })
    }
    await expect(change({ status: 'lost' as never })).rejects.toThrow()
    // What a person needs to know about each one is always there.
    for (const status of ['failed', 'doubtful'] as const) {
      const unsaid = { status, sentAt: null, detail: null }
      await expect(
        run((tx) => tx.update(outbox).set(unsaid)),
        status,
      ).rejects.toThrow()
      await expect(db.update(accountOutbox).set(unsaid), status).rejects.toThrow()
    }
    for (const how of [{ status: 'sent' as const }, { sentAt: new Date() }]) {
      await expect(run((tx) => tx.update(outbox).set(how))).rejects.toThrow()
      await expect(db.update(accountOutbox).set(how)).rejects.toThrow()
    }
  })
})

describe('enqueueAccountMail', () => {
  it('works the same for whoever has no company yet', async () => {
    const send = (subject?: string) =>
      enqueueAccountMail(test.accounts.db, 'enlace-de-ana', mail(subject))
    expect((await Promise.all([send(), send(), send()])).filter(Boolean)).toHaveLength(1)
    await expect(send('Otro')).rejects.toThrow('enlace-de-ana')
    const kept = test.accounts.db.select().from(accountOutbox)
    expect(await kept.where(eq(accountOutbox.idempotencyKey, 'enlace-de-ana'))).toMatchObject([
      { status: 'pending', message: { subject: 'Hola' } },
    ])
  })
})
