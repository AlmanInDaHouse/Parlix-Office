import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { ensureOrganization, type OrgTx } from '../../src/db/index.ts'
import { leavingMail } from '../../src/modules/comms/index.ts'
import { mailFacts } from '../../src/modules/work/index.ts'
import { tryToSend } from '../../src/outbox/attempt.ts'
import { companyBox, type Leaving } from '../../src/outbox/box.ts'
import { enqueueOutgoing } from '../../src/outbox/index.ts'
import { outbox } from '../../src/outbox/tables.ts'
import type { Delivery } from '../../src/ports/mail.ts'
import { createSimulatedMail } from '../../src/ports/simulated-mail.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { eventsOf } from './work.ts'

// What another module has to say of what leaves, and what becomes of one that has left when somebody had already
// given it up: whoever decides about it sees what has happened, and not the console only (review of 102).

const orgId = randomUUID()
const surely = { over: new AbortController().signal, check: async () => {} }
const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {})
let test: TestDatabase
beforeAll(async () => {
  test = await createTestDatabase()
  await ensureOrganization(test.config, { id: orgId, name: 'Prueba', slug: orgId })
})
afterAll(() => test?.destroy())

const inCompany = <T>(run: (tx: OrgTx) => Promise<T>) => test.database.withOrg(orgId, run)
async function write() {
  const id = randomUUID()
  const to = `${id}@prueba.example`
  const message = { kind: 'mail' as const, to, subject: 'Hola', text: 'Hola', html: '<p>Hola</p>' }
  await inCompany((tx) => enqueueOutgoing(tx, id, message, { id }))
  const row = async () =>
    (await inCompany((tx) => tx.select().from(outbox).where(eq(outbox.id, id))))[0]
  return { id, to, row }
}
function look(check: Leaving['check'] = async () => null) {
  const sent: string[] = []
  const leaving: Leaving = { check, sent: async (_tx, { id }) => void sent.push(id) }
  return { sent, box: companyBox(test.database, orgId, undefined, leaving) }
}

it.each([
  ['did not know how it went', false, 'doubtful'],
  ['took it back to try again', true, 'pending'],
])(
  'one that has left is down as sent, and told once, although another one %s',
  async (_w, remembers, left) => {
    const mail = createSimulatedMail()
    mail.remembers = remembers
    const { id, to, row } = await write()
    const { box, sent } = look()
    const begun = Promise.withResolvers<void>()
    const end = Promise.withResolvers<Delivery>()
    mail.plan(to, () => {
      begun.resolve()
      return end.promise
    })
    const late = tryToSend(box, id, { ...surely, mail })
    await begun.promise
    await tryToSend(box, id, { ...surely, mail })
    expect((await row())?.status).toBe(left)
    end.resolve({ outcome: 'delivered' })
    await late

    expect(await row()).toMatchObject({
      status: 'sent',
      attempts: 1,
      detail: null,
      notBefore: null,
    })
    expect(sent).toEqual([id])
    expect(warnings.mock.calls.flat().join('\n')).toContain('Ya está corregido')
    // And nobody sends it again.
    await tryToSend(box, id, { ...surely, mail })
    expect(mail.inbox).toHaveLength(1)
  },
)

it('whoever had been told that nobody could tell how it went is told that it is not so any more', async () => {
  const mail = createSimulatedMail()
  mail.remembers = false
  const { id, to, row } = await write()
  const box = companyBox(test.database, orgId, undefined, leavingMail(mailFacts))
  const told = async () =>
    (await eventsOf(test.database, orgId)).filter(
      (event) => event.type === 'mail.changed' && event.data.outgoingId === id,
    ).length
  const begun = Promise.withResolvers<void>()
  const end = Promise.withResolvers<Delivery>()
  mail.plan(to, () => {
    begun.resolve()
    return end.promise
  })
  const late = tryToSend(box, id, { ...surely, mail })
  await begun.promise
  await tryToSend(box, id, { ...surely, mail })
  expect([(await row())?.status, await told()]).toEqual(['doubtful', 1])
  end.resolve({ outcome: 'delivered' })
  await late
  expect([(await row())?.status, await told()]).toEqual(['sent', 2])
})

it('one that must not leave has failed, saying why, without anybody having tried', async () => {
  const mail = createSimulatedMail()
  const { id, to, row } = await write()
  const seen: unknown[] = []
  const { box, sent } = look(async (_tx, { letter }) => {
    seen.push(letter.to)
    return 'No se puede.'
  })
  expect(await tryToSend(box, id, { ...surely, mail })).toBeNull()
  expect(await row()).toMatchObject({ status: 'failed', attempts: 0, detail: 'No se puede.' })
  expect([seen, sent, mail.inbox]).toEqual([[to], [], []])
})

it('that it has left and what is told of it are saved together, or neither of them is', async () => {
  const mail = createSimulatedMail()
  const { id, row } = await write()
  const { box } = look()
  const broken = companyBox(test.database, orgId, undefined, {
    check: async () => null,
    sent: async () => {
      throw new Error('no se puede contar')
    },
  })
  await expect(tryToSend(broken, id, { ...surely, mail })).rejects.toThrow('no se puede contar')
  expect((await row())?.status).toBe('sending')
  // The next one finds out that it got there, and does not send it again.
  await tryToSend(box, id, { ...surely, mail })
  expect((await row())?.status).toBe('sent')
  expect(mail.inbox).toHaveLength(1)
})
