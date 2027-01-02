import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { agentGrant } from '../../src/modules/agents/tables.ts'
import { reviseApproval } from '../../src/modules/approvals/index.ts'
import type { ActionRow } from '../../src/modules/approvals/tables.ts'
import { tasksOfActions } from '../../src/modules/work/index.ts'
import { cancelTask } from '../../src/modules/work/manage.ts'
import { resolveOutgoing, wakeOutgoing } from '../../src/outbox/index.ts'
import type { Delivery } from '../../src/ports/mail.ts'
import { type ActionBench, openActionBench, support } from './action-bench.ts'
import { reply } from './actions.ts'
import { openTestApp, type TestApp } from './app.ts'
import { type Browser, createPerson } from './people.ts'
import { finishes, plansFor, reviews, uses } from './task-bench.ts'
import { untilWaiting } from './waiting.ts'

// An agent writes to the same client twice in the same turn, each time with other words (spec 301). To the
// fingerprint they are two mails. To the client they would be too, and only one of them gets there.

let bench: ActionBench
let app: TestApp
let marta: Browser
beforeAll(async () => {
  bench = await openActionBench()
  app = await openTestApp(bench.test)
  const options = { name: 'Marta Quiroga', orgId: bench.orgId, role: 'owner' } as const
  marta = (await app.signedIn(options)).browser
  await bench.inCompany((tx) =>
    tx
      .insert(agentGrant)
      .values({ agentId: support.id, tool: 'directory.find' })
      .onConflictDoNothing(),
  )
})
beforeEach(() => bench.reset())
afterAll(async () => {
  await app?.close()
  await bench?.close()
})

const FIRST = 'Hola, Inés.'
const SECOND = 'Hola Inés.'
const POSTPONED = { outcome: 'postponed', reason: 'Ahora no lo aceptan.' } as const

/** One turn that writes to Inés, and writes to her again once `meanwhile` has happened to the first. */
function writesTwice(
  meanwhile: (first: ActionRow) => Promise<unknown> = async () => {},
  again = reply(SECOND),
) {
  let hasHappened = false
  bench.model(async ({ kind, used, taskId }) => {
    if (kind === 'plan') return plansFor(support.id)
    if (kind !== 'work') return undefined
    if (used.length === 0) return uses('mail.reply', reply(FIRST))
    if (used.length > 1) return finishes('Hecho.')
    if (!hasHappened) await meanwhile(await bench.actionOf(taskId))
    hasHappened = true
    return uses('mail.reply', again)
  })
  return bench.ask('Contesta a Inés.')
}
/** What she has asked somewhere else, which is another conversation. */
const ELSEWHERE = reply(SECOND, { threadId: 'otro-hilo-de-ines' })
/** What the agent was told the second time. */
const toldIn = (taskId: string) =>
  bench
    .turnsOf(taskId, 'work')
    .map(({ used }) => used[1])
    .find((use) => use !== undefined)
const bodiesOf = (to: string) =>
  bench.inbox(to).map(({ text }) => [FIRST, SECOND].filter((body) => text.includes(body)))
const wentIn = async (taskId: string) =>
  (await bench.actionsOf(taskId)).map(({ args, status, outcome }) => [args.body, status, outcome])

describe('when nobody has to approve it', () => {
  beforeEach(() => bench.autonomy('autonomous'))

  it('and the first one has left, the second one does not, and the agent gets to know', async () => {
    const to = bench.newClient()
    const taskId = await writesTwice(() => expect.poll(() => bench.inbox(to)).toHaveLength(1))
    await bench.until(taskId, 'done')
    expect(toldIn(taskId)?.failed).toContain('ya le has escrito')
    expect(await wentIn(taskId)).toEqual([[FIRST, 'allowed', 'done']])
    await expect.poll(() => bodiesOf(to)).toEqual([[FIRST]])
  })

  it('nor does it if the first one is leaving right now', async () => {
    const to = bench.newClient()
    const slow = bench.slowly(to)
    const taskId = await writesTwice(() => slow.begun)
    await bench.until(taskId, 'done')
    expect(toldIn(taskId)?.failed).toContain('ya le has escrito')
    slow.end()
    await expect.poll(() => bodiesOf(to)).toEqual([[FIRST]])
    expect(await wentIn(taskId)).toEqual([[FIRST, 'allowed', 'done']])
  })

  it('nor if nobody can tell whether it got there', async () => {
    const to = bench.newClient()
    bench.mail.plan(to, { outcome: 'unknown' })
    bench.mail.remembers = false
    try {
      const taskId = await writesTwice(({ id }) =>
        expect.poll(() => bench.mailOf(id)).toMatchObject({ status: 'doubtful' }),
      )
      await bench.until(taskId, 'done')
      expect(toldIn(taskId)?.failed).toContain('ya le has escrito')
      const { id } = await bench.actionOf(taskId)
      // Somebody still has to say how it went, and until then it is as it was.
      expect(await bench.mailOf(id)).toMatchObject({ status: 'doubtful', unwanted: false })
      expect(bench.inbox(to)).toEqual([])
    } finally {
      bench.mail.remembers = true
    }
  })

  it('and the first one is still in the outbox, the second one goes in its place', async () => {
    const to = bench.newClient()
    bench.mail.plan(to, POSTPONED)
    const taskId = await writesTwice(({ id }) =>
      expect.poll(() => bench.mailOf(id)).toMatchObject({ status: 'pending', attempts: 1 }),
    )
    await bench.until(taskId, 'done')
    expect(await wentIn(taskId)).toEqual([
      [FIRST, 'superseded', null],
      [SECOND, 'allowed', 'done'],
    ])
    const [first] = await bench.actionsOf(taskId)
    expect(await bench.mailOf(first?.id ?? '')).toMatchObject({ status: 'discarded' })
    // Without the second entry, the log would say that somebody was written to who was not.
    const entries = await bench.auditOf(first?.id ?? '')
    expect(entries.map(({ action, text }) => [action, text])).toEqual([
      ['action.done', 'ha hecho «Responder a un cliente»'],
      ['approval.superseded', 'ha puesto otra en lugar de «Responder a un cliente»'],
    ])
    await expect.poll(() => bodiesOf(to)).toEqual([[SECOND]])
  })
})

describe('when somebody has to approve it', () => {
  it('only the second one can be approved, and the first one is over', async () => {
    const to = bench.newClient()
    const taskId = await writesTwice()
    await bench.until(taskId, 'waiting_approval')
    const [first, second] = await bench.actionsOf(taskId)
    if (!first || !second) throw new Error('Faltan acciones')
    expect(first).toMatchObject({
      status: 'superseded',
      supersededBy: second.id,
      // Nobody has decided about it, and no agent can.
      decidedBy: { type: 'system', label: 'Parlix Office' },
    })
    expect(second).toMatchObject({ status: 'pending', args: { body: SECOND } })
    await expect(bench.decide(first)).rejects.toMatchObject({ code: 'conflict' })
    const flowOf = 'SELECT state FROM flow WHERE id = $1'
    await expect
      .poll(async () => (await bench.admin.query(flowOf, [first.id])).rows)
      .toEqual([{ state: 'finished' }])
    await bench.decide(second)
    await bench.until(taskId, 'done')
    await expect.poll(() => bodiesOf(to)).toEqual([[SECOND]])
    expect(await bench.mailsOf(first.id)).toEqual([])
  })

  it('and they have approved the first one, that is the one that goes, although it has not left', async () => {
    const to = bench.newClient()
    bench.mail.plan(to, POSTPONED)
    const taskId = await writesTwice(async (first) => {
      await bench.decide(first)
      await expect.poll(() => bench.mailOf(first.id)).toMatchObject({ attempts: 1 })
    })
    await bench.until(taskId, 'done')
    expect(toldIn(taskId)?.failed).toContain('ya le has escrito')
    expect(await wentIn(taskId)).toEqual([[FIRST, 'approved', 'done']])
    const { id } = await bench.actionOf(taskId)
    await bench.admin.query('UPDATE outbox SET not_before = NULL WHERE action_id = $1', [id])
    await bench.inCompany(wakeOutgoing)
    await expect.poll(() => bodiesOf(to)).toEqual([[FIRST]])
  })

  it('and they approve the first one while the second is being asked for, it is too late', async () => {
    const { admin } = bench
    await admin.query(`CREATE FUNCTION public.stop_here() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN PERFORM pg_advisory_xact_lock(301); RETURN NEW; END $$`)
    await admin.query(`CREATE TRIGGER stop_here BEFORE INSERT ON action FOR EACH ROW
      WHEN (NEW.args ->> 'body' = '${SECOND}') EXECUTE FUNCTION public.stop_here()`)
    await admin.query('SELECT pg_advisory_lock(301)')
    try {
      const to = bench.newClient()
      const first = Promise.withResolvers<ActionRow>()
      const taskId = await writesTwice(async (row) => first.resolve(row))
      const row = await first.promise
      // The agent has already seen that nobody had decided, and it has not said yet that the first one is over.
      await untilWaiting(bench.test, 1)
      const approved = bench.decide(row).then(
        () => 'approved',
        ({ code }) => code,
      )
      await untilWaiting(bench.test, 2, approved)
      await admin.query('SELECT pg_advisory_unlock(301)')
      expect(await approved).toBe('conflict')
      await bench.until(taskId, 'waiting_approval')
      expect(await wentIn(taskId)).toEqual([
        [FIRST, 'superseded', null],
        [SECOND, 'pending', null],
      ])
      for (const one of await bench.actionsOf(taskId)) {
        if (one.status === 'pending') await bench.decide(one)
      }
      await bench.until(taskId, 'done')
      await expect.poll(() => bodiesOf(to)).toEqual([[SECOND]])
    } finally {
      await admin.query('SELECT pg_advisory_unlock_all()')
      await admin.query('DROP FUNCTION public.stop_here CASCADE')
    }
  })

  it('and they approve the first one right before, the second one is not asked for', async () => {
    const to = bench.newClient()
    let approved: Promise<unknown> = Promise.resolve()
    let free: Promise<unknown> = Promise.resolve()
    const taskId = await writesTwice(async (row) => {
      await bench.admin.query('BEGIN')
      await bench.admin.query('SELECT FROM task WHERE id = $1 FOR UPDATE', [row.taskId])
      approved = bench.decide(row)
      await untilWaiting(bench.test, 1, approved)
      // The agent is the second one in the queue, and by then whoever approves is the first.
      free = untilWaiting(bench.test, 2).then(() => bench.admin.query('COMMIT'))
    })
    await bench.until(taskId, 'done')
    await Promise.all([approved, free])
    expect(toldIn(taskId)?.failed).toMatch(/ya ha decidido|ya le has escrito/)
    expect(await wentIn(taskId)).toEqual([[FIRST, 'approved', 'done']])
    await expect.poll(() => bodiesOf(to)).toEqual([[FIRST]])
  })

  it('and they have changed the first one, what they wrote is not taken away', async () => {
    const to = bench.newClient()
    const theirs = 'Hola, Inés. Te llamo mañana.'
    const taskId = await writesTwice(({ id, contentHash }) =>
      reviseApproval(
        bench.marta,
        id,
        { contentHash, args: { body: theirs } },
        { tasks: tasksOfActions, outside: bench.outside },
      ),
    )
    await bench.until(taskId, 'waiting_approval')
    expect(toldIn(taskId)?.failed).toContain('Una persona ya ha decidido')
    const pending = (await bench.actionsOf(taskId)).filter(({ status }) => status === 'pending')
    expect(pending.map(({ args }) => args.body)).toEqual([theirs])
    for (const one of pending) await bench.decide(one)
    await bench.until(taskId, 'done')
    await expect.poll(() => bench.inbox(to)).toHaveLength(1)
  })

  it('and they have just said no, nothing else is asked for until it knows why', async () => {
    const to = bench.newClient()
    const taskId = await writesTwice((first) => bench.decide(first, bench.marta, 'rejected'))
    await bench.until(taskId, 'waiting_approval')
    expect(toldIn(taskId)?.failed).toContain('acaba de decir que no')
    const works = (await bench.kindsOf(taskId)).filter((kind) => kind.startsWith('work'))
    expect(works).toEqual(['work done', 'work done'])
    // By then it does not write the first one again, which is what it does in this test, but only the second.
    expect(await wentIn(taskId)).toEqual([
      [FIRST, 'rejected', null],
      [SECOND, 'pending', null],
    ])
    for (const one of await bench.actionsOf(taskId)) {
      if (one.status === 'pending') await bench.decide(one)
    }
    await bench.until(taskId, 'done')
    await expect.poll(() => bodiesOf(to)).toEqual([[SECOND]])
  })
})

describe('when the two are for the same client, each in a thread of hers', () => {
  it('both wait for somebody, and each one leaves when it is let', async () => {
    const to = bench.newClient()
    const taskId = await writesTwice(undefined, ELSEWHERE)
    await bench.until(taskId, 'waiting_approval')
    expect(await wentIn(taskId)).toEqual([
      [FIRST, 'pending', null],
      [SECOND, 'pending', null],
    ])
    const [first, second] = await bench.actionsOf(taskId)
    if (!first || !second) throw new Error('Faltan acciones')
    await bench.decide(second)
    await expect.poll(() => bodiesOf(to)).toEqual([[SECOND]])
    await bench.decide(first)
    await bench.until(taskId, 'done')
    await expect.poll(() => bodiesOf(to)).toEqual([[SECOND], [FIRST]])
  })

  it('both leave, although the first one had left already, when nobody has to let them', async () => {
    await bench.autonomy('autonomous')
    const to = bench.newClient()
    const taskId = await writesTwice(
      () => expect.poll(() => bench.inbox(to)).toHaveLength(1),
      ELSEWHERE,
    )
    await bench.until(taskId, 'done')
    await expect.poll(() => bodiesOf(to)).toEqual([[FIRST], [SECOND]])
    expect(await wentIn(taskId)).toEqual([
      [FIRST, 'allowed', 'done'],
      [SECOND, 'allowed', 'done'],
    ])
  })

  it('a no in one of them is not a no in the other', async () => {
    const to = bench.newClient()
    const taskId = await writesTwice(
      (first) => bench.decide(first, bench.marta, 'rejected'),
      ELSEWHERE,
    )
    await expect
      .poll(async () => (await wentIn(taskId)).map(([body, status]) => [body, status]))
      .toEqual(
        expect.arrayContaining([
          [FIRST, 'rejected'],
          [SECOND, 'pending'],
        ]),
      )
    // It gets to know in its next go, which is after it was asked for.
    await expect.poll(() => toldIn(taskId)).toMatchObject({ failed: null })
    expect(bodiesOf(to)).toEqual([])
    await cancelTask(bench.marta, taskId)
  })

  it('nor is what somebody has written in one of them what goes in the other', async () => {
    const to = bench.newClient()
    const theirs = 'Hola, Inés. Te llamo mañana.'
    const taskId = await writesTwice(
      ({ id, contentHash }) =>
        reviseApproval(
          bench.marta,
          id,
          { contentHash, args: { body: theirs } },
          { tasks: tasksOfActions, outside: bench.outside },
        ),
      ELSEWHERE,
    )
    await bench.until(taskId, 'waiting_approval')
    const pending = (await bench.actionsOf(taskId)).filter(({ status }) => status === 'pending')
    expect(pending.map(({ args }) => args.body)).toEqual([theirs, SECOND])
    for (const one of pending) await bench.decide(one)
    await bench.until(taskId, 'done')
    await expect.poll(() => bench.inbox(to)).toHaveLength(2)
  })

  it('and one of which it is not known in which it is counts as the same', async () => {
    const to = bench.newClient()
    const taskId = await writesTwice(
      ({ id }) => bench.admin.query('UPDATE action SET answering = NULL WHERE id = $1', [id]),
      ELSEWHERE,
    )
    await bench.until(taskId, 'waiting_approval')
    expect(await wentIn(taskId)).toEqual([
      [FIRST, 'superseded', null],
      [SECOND, 'pending', null],
    ])
    await cancelTask(bench.marta, taskId)
    expect(bodiesOf(to)).toEqual([])
  })
})

it('what is for somebody else is never the same, although it is not known in which thread it was', async () => {
  const [ines, other] = [bench.newClient(), 'otra@cliente.example']
  bench.world.writers.set('hilo-de-otra', other)
  const taskId = await writesTwice(
    ({ id }) => bench.admin.query('UPDATE action SET answering = NULL WHERE id = $1', [id]),
    reply(SECOND, { threadId: 'hilo-de-otra' }),
  )
  await bench.until(taskId, 'waiting_approval')
  const asked = (await bench.actionsOf(taskId)).map(({ recipient, status }) => [recipient, status])
  expect(asked).toEqual([
    [ines, 'pending'],
    [other, 'pending'],
  ])
  await cancelTask(bench.marta, taskId)
})

it('when somebody approved the first one and it was turned down where it was going, a person decides what to do', async () => {
  const to = bench.newClient()
  bench.mail.plan(to, { outcome: 'refused', reason: 'El buzón está lleno.' })
  const taskId = await writesTwice(async (first) => {
    await bench.decide(first)
    await expect.poll(() => bench.mailOf(first.id)).toMatchObject({ status: 'failed' })
  })
  await bench.until(taskId, 'done')
  const told = String(toldIn(taskId)?.failed)
  // Nobody has written to her, and that is what it would say when it ends.
  expect(told).not.toContain('ya le has escrito')
  expect(told).toContain('no ha podido salir')
  expect(told).toContain('te esperan')
  // If it wrote another one, and the person sends this one again, she would get both.
  expect(await wentIn(taskId)).toEqual([[FIRST, 'approved', 'done']])
  const { id } = await bench.actionOf(taskId)
  const mail = await bench.mailOf(id)
  expect(mail).toMatchObject({ status: 'failed', unwanted: false })
  await bench.inCompany(async (tx) => {
    await resolveOutgoing(tx, mail?.id, 'retry')
    await wakeOutgoing(tx)
  })
  await expect.poll(() => bodiesOf(to)).toEqual([[FIRST]])
})

it('and so it is told when it was leaving as its review found something wrong, and it was turned down later', async () => {
  await bench.autonomy('autonomous')
  const to = bench.newClient()
  const begun = Promise.withResolvers<void>()
  const end = Promise.withResolvers<Delivery>()
  bench.mail.plan(to, () => {
    begun.resolve()
    return end.promise
  })
  bench.model(async ({ kind, used, taskId }) => {
    if (kind === 'plan') return plansFor(support.id)
    if (kind === 'review') {
      await begun.promise
      return bench.turnsOf(taskId, 'review').length === 1 ? reviews('Falta algo.') : reviews()
    }
    if (kind !== 'work') return undefined
    if (used.length > 0) return finishes('Hecho.')
    const [first] = await bench.actionsOf(taskId)
    if (!first) return uses('mail.reply', reply(FIRST))
    end.resolve({ outcome: 'refused', reason: 'El buzón está lleno.' })
    await expect.poll(() => bench.mailOf(first.id)).toMatchObject({ status: 'failed' })
    return uses('mail.reply', reply(SECOND))
  })
  const taskId = await bench.ask('Contesta a Inés.')
  await bench.until(taskId, 'done')
  const told = bench.turnsOf(taskId, 'work').flatMap(({ used }) => used[0]?.failed ?? [])
  expect(told).toEqual([expect.stringContaining('no ha podido salir')])
  expect(await wentIn(taskId)).toEqual([[FIRST, 'allowed', 'done']])
  expect(bodiesOf(to)).toEqual([])
})

describe('when a record is deleted half way and the turn is done again', () => {
  /** It looks somebody up, writes, and is done again from the start; and this time it writes something else. */
  async function doneAgain(meanwhile: (first: ActionRow) => Promise<unknown>) {
    const name = `Zoraida Quintana${crypto.randomUUID().slice(0, 8)}`
    const { data: gone } = await createPerson(marta, name, { jobTitle: 'Archivera' })
    const [asked, thinking] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    let calls = 0
    bench.model(async ({ kind }) => {
      if (kind === 'plan') return plansFor(support.id)
      if (kind !== 'work') return undefined
      calls += 1
      if (calls === 1) return uses('directory.find', { query: name })
      if (calls === 2) return uses('mail.reply', reply(FIRST))
      if (calls === 4) return uses('mail.reply', reply(SECOND))
      if (calls === 3) {
        asked.resolve()
        await thinking.promise
      }
      return finishes('Hecho.')
    })
    const taskId = await bench.ask('Contesta a Inés.')
    await asked.promise
    await meanwhile(await bench.actionOf(taskId))
    const { status } = await marta.call('deletePerson', { params: { personId: gone.id } })
    expect(status).toBe(200)
    await expect.poll(() => calls).toBe(5)
    thinking.resolve()
    return taskId
  }

  it('there is only one to approve, and only one that gets there', async () => {
    const to = bench.newClient()
    const taskId = await doneAgain(async () => {})
    await bench.until(taskId, 'waiting_approval')
    expect(await wentIn(taskId)).toEqual([
      [FIRST, 'superseded', null],
      [SECOND, 'pending', null],
    ])
    await bench.decide((await bench.actionsOf(taskId))[1] as ActionRow)
    await bench.until(taskId, 'done')
    await expect.poll(() => bodiesOf(to)).toEqual([[SECOND]])
  })

  it('and it had already left, it does not write again', async () => {
    const to = bench.newClient()
    const taskId = await doneAgain(async (first) => {
      await bench.decide(first)
      await expect.poll(() => bench.inbox(to)).toHaveLength(1)
    })
    await bench.until(taskId, 'done')
    expect(bench.turnsOf(taskId, 'work').at(-1)?.used.at(-1)?.failed).toContain('ya le has escrito')
    expect(await wentIn(taskId)).toEqual([[FIRST, 'approved', 'done']])
    expect(bodiesOf(to)).toEqual([[FIRST]])
  })
})
