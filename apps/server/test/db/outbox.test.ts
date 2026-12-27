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
import { createTestDatabase, type TestDatabase } from './harness.ts'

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
    send: (key: string, message = mail()) =>
      test.database.withOrg(id, (tx) => enqueueOutgoing(tx, key, message)),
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
      { idempotencyKey: 'aviso', status: 'pending', message: mail() },
    ])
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

  it('keeps the keys of each company apart', async () => {
    const [a, b] = [await newCompany(), await newCompany()]
    expect([await a.send('misma'), await b.send('misma')]).toEqual([true, true])
  })

  it('knows the states a message can be in, and no other', async () => {
    const { run, send } = await newCompany()
    await send('estados')
    await enqueueAccountMail(test.accounts, 'estados', mail())
    const { db } = test.accounts
    for (const status of OutgoingStatus.options) {
      await run((tx) => tx.update(outbox).set({ status }))
      await db.update(accountOutbox).set({ status })
    }
    const lost = { status: 'lost' as never }
    await expect(run((tx) => tx.update(outbox).set(lost))).rejects.toThrow()
    await expect(db.update(accountOutbox).set(lost)).rejects.toThrow()
  })
})

describe('enqueueAccountMail', () => {
  it('works the same for whoever has no company yet', async () => {
    const send = (subject?: string) =>
      enqueueAccountMail(test.accounts, 'verificar-ana', mail(subject))
    expect((await Promise.all([send(), send(), send()])).filter(Boolean)).toHaveLength(1)
    await expect(send('Otro')).rejects.toThrow('verificar-ana')
    const kept = test.accounts.db.select().from(accountOutbox)
    expect(await kept.where(eq(accountOutbox.idempotencyKey, 'verificar-ana'))).toMatchObject([
      { status: 'pending', message: { subject: 'Hola' } },
    ])
  })
})
