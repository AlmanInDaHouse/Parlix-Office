import type { AgentInput } from '@office/contracts/api'
import { eq, sql } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { OrgTx } from '../../src/db/index.ts'
import { readAgent } from '../../src/modules/agents/agents.ts'
import { haltAgents } from '../../src/modules/agents/halts.ts'
import {
  type AgentDependencies,
  deleteAgent,
  updateAgent,
} from '../../src/modules/agents/manage.ts'
import { agent, halt } from '../../src/modules/agents/tables.ts'
import { tellWaiting, waitingInOutbox } from '../../src/modules/comms/index.ts'
import { resolveMail } from '../../src/modules/comms/outgoing.ts'
import { mailWaiting } from '../../src/modules/comms/tables.ts'
import { mailFacts, resumeWork, workOfAgent } from '../../src/modules/work/index.ts'
import { cancelTask } from '../../src/modules/work/manage.ts'
import { task } from '../../src/modules/work/tables.ts'
import { enqueueOutgoing, wakeOutgoing } from '../../src/outbox/index.ts'
import { type MailBench, openMailBench } from './mail-bench.ts'
import { finishes, uses } from './task-bench.ts'
import { door, untilWaiting } from './waiting.ts'
import { agentCalled, eventsOf, personIn } from './work.ts'

// Whoever has the list of what could not leave in front of them gets to know that it is not as it was (spec 302): once
// when a mail begins to wait for a person and once when it does not any more, whatever it was that made it so.

const support = agentCalled('Agente de atención')
const elsewhere = agentCalled('Agente de marketing').departmentId ?? ''
const SUBJECT = 'Un asunto que es del cliente'
const REFUSED = { outcome: 'refused', reason: 'El buzón está lleno.' } as const
const POSTPONED = { outcome: 'postponed', reason: 'Ahora no lo aceptan.' } as const
let bench: MailBench
let admin: pg.Client
let nuria: ReturnType<typeof personIn>
beforeAll(async () => {
  bench = await openMailBench({ waitsMs: [0] })
  admin = await bench.test.connect('admin')
  nuria = personIn(bench.test.database, 'Nuria Campos', 'manager', {
    manages: [support.departmentId ?? ''],
  })
})
afterAll(() => bench?.close())

/** What everybody has been told is what there is, however it has got there. */
afterEach(async () => {
  bench.model(() => undefined)
  bench.mail.remembers = true
  const both = () =>
    bench.test.database.withOrg(
      bench.orgId,
      async (tx) => {
        const told = await tx.select().from(mailWaiting)
        const waits = await waitingInOutbox(mailFacts)(tx, bench.marta)
        return [told.map(({ outboxId }) => outboxId), waits.map(({ id }) => id)].map((ids) =>
          ids.toSorted(),
        )
      },
      { isolationLevel: 'repeatable read' },
    )
  const [told, waits] = await both()
  expect(told).toEqual(waits)
})

const stop = (halted: boolean, scope: 'agent' | 'department' | 'organization' = 'agent') => {
  const id = scope === 'agent' ? support.id : (support.departmentId ?? '')
  const where = scope === 'organization' ? { type: scope } : { type: scope, id }
  return haltAgents(bench.marta, { scope: where, halted, reason: null }, { resumeWork })
}

let many = 0
const newClient = () => ({ name: 'Inés Vidal', email: `ines-${++many}@avisos.example` })
type Client = ReturnType<typeof newClient>
const mailTo = async ({ email }: Client) => {
  const mails = (await bench.outbox()).filter(({ message }) => message.to === email)
  const row = mails.find(({ status }) => status !== 'discarded') ?? mails[0]
  if (!row) throw new Error('No hay ninguna respuesta')
  return row
}
const statusTo = async (client: Client) => (await mailTo(client)).status
const resolve = (id: string, outcome: 'sent' | 'retry' | 'discard') =>
  resolveMail(nuria, id, outcome, mailFacts)

const changesOf = async (id: string) =>
  (await eventsOf(bench.test.database, bench.orgId)).filter(
    (event) => event.type === 'mail.changed' && event.data.outgoingId === id,
  )
const timesTold = async (id: string) => (await changesOf(id)).length

const writes = (from: Client, answers?: string) =>
  bench.write({
    from,
    subject: SUBJECT,
    text: 'El aire no enfría.',
    headers: answers ? { 'In-Reply-To': `<${answers}>` } : {},
  })
/** One whose answer somebody has let go, and that goes however it is said to. */
async function answered(...how: Parameters<MailBench['mail']['plan']>[1][]) {
  const from = newClient()
  for (const one of how) bench.mail.plan(from.email, one)
  const messageId = writes(from)
  const taskId = await bench.taskOf(messageId)
  await bench.until(taskId, 'waiting_approval')
  await bench.decide(taskId, 'approved')
  return { from, messageId, taskId }
}
/** Nobody hands out the rest of the work until it is let, so the task is still open. */
function holdPlans() {
  const { opened, open } = door()
  bench.model(async ({ kind }) => {
    if (kind === 'plan') await opened
    return undefined
  })
  return open
}
/** One that has failed while its task is still under way. */
async function failedHalfWay() {
  const open = holdPlans()
  const from = newClient()
  bench.mail.plan(from.email, REFUSED)
  const messageId = writes(from)
  const taskId = await bench.taskOf(messageId)
  await expect.poll(async () => (await bench.actionsOf(taskId)).length).toBe(1)
  await bench.decide(taskId, 'approved')
  await expect.poll(() => mailTo(from).catch(() => null)).toMatchObject({ status: 'failed' })
  const { id } = await mailTo(from)
  expect(await timesTold(id)).toBe(1)
  return { from, messageId, taskId, id, open }
}
/** One that is tried again much later, with its task over and nobody stopped. */
async function forLater() {
  const { from, taskId } = await answered(POSTPONED)
  await expect.poll(() => mailTo(from).catch(() => null)).toMatchObject({ attempts: 1 })
  await bench.until(taskId, 'done')
  const { id } = await mailTo(from)
  await admin.query(`UPDATE outbox SET not_before = now() + interval '1 hour' WHERE id = $1`, [id])
  expect(await timesTold(id)).toBe(0)
  return { from, taskId, id }
}

describe('a mail that waits for somebody because of how it went', () => {
  it.each([
    ['failed', REFUSED, 'retry', 'sent'],
    ['failed', REFUSED, 'discard', 'discarded'],
    ['doubtful', { outcome: 'unknown' }, 'sent', 'sent'],
    ['doubtful', { outcome: 'unknown' }, 'retry', 'sent'],
    ['doubtful', { outcome: 'unknown' }, 'discard', 'discarded'],
  ] as const)(
    'is told when it is %s, and when somebody decides: %o, %s',
    async (was, how, says, is) => {
      bench.mail.remembers = was === 'failed'
      const { from, taskId } = await answered(how)
      await expect.poll(() => mailTo(from).catch(() => null)).toMatchObject({ status: was })
      const { id } = await mailTo(from)
      expect(await timesTold(id)).toBe(1)
      bench.mail.remembers = true
      await resolve(id, says)
      await expect.poll(() => statusTo(from)).toBe(is)
      await bench.until(taskId, 'done')

      const told = await changesOf(id)
      // It does not say what has happened with it, nor who has decided: with the two times, how long they took.
      const event = {
        schema: 'office-event/1',
        seq: expect.any(Number),
        at: expect.any(String),
        type: 'mail.changed',
        actor: { type: 'system', id: null, label: 'Parlix Office' },
        target: { type: 'agent', id: support.id },
        taskId,
        data: { outgoingId: id },
      }
      expect(told).toEqual([event, event])
    },
  )

  it('is told again if it goes wrong again', async () => {
    const { from } = await answered(REFUSED, REFUSED)
    await expect.poll(() => mailTo(from).catch(() => null)).toMatchObject({ status: 'failed' })
    const { id } = await mailTo(from)
    await resolve(id, 'retry')
    await expect.poll(() => mailTo(from)).toMatchObject({ status: 'failed', attempts: 2 })
    expect(await timesTold(id)).toBe(3)
  })

  it('is not told while it is tried again, which is up to nobody', async () => {
    const { from } = await answered(POSTPONED)
    await expect.poll(() => mailTo(from).catch(() => null)).toMatchObject({ attempts: 1 })
    const { id } = await mailTo(from)
    await admin.query('UPDATE outbox SET not_before = NULL WHERE id = $1', [id])
    await bench.inCompany(wakeOutgoing)
    await expect
      .poll(() => mailTo(from), { timeout: 15_000 })
      .toMatchObject({
        status: 'sent',
        attempts: 2,
      })
    expect(await timesTold(id)).toBe(0)
  }, 30_000)

  it('is told when whoever sends it finds something wrong in what it says', async () => {
    await admin.query(`CREATE FUNCTION public.harm() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN NEW.message := jsonb_set(NEW.message, '{text}', '"Hola."'); RETURN NEW; END $$`)
    await admin.query(
      'CREATE TRIGGER harm BEFORE INSERT ON outbox FOR EACH ROW EXECUTE FUNCTION public.harm()',
    )
    try {
      const { from } = await answered()
      await expect
        .poll(() => mailTo(from).catch(() => null))
        .toMatchObject({ status: 'failed', attempts: 0 })
      expect(await timesTold((await mailTo(from)).id)).toBe(1)
    } finally {
      await admin.query('DROP TRIGGER harm ON outbox')
      await admin.query('DROP FUNCTION public.harm')
    }
  })

  it('is told of an invitation too, which is of no agent and no task', async () => {
    const to = 'persona-nueva@avisos.example'
    bench.mail.plan(to, REFUSED)
    const message = {
      kind: 'mail' as const,
      to,
      subject: 'Te han invitado',
      text: 'Entra',
      html: '',
    }
    await bench.inCompany((tx) => enqueueOutgoing(tx, 'invitation:avisos', message))
    const its = { name: '', email: to }
    await expect.poll(() => statusTo(its)).toBe('failed')
    const { id } = await mailTo(its)
    await resolveMail(bench.marta, id, 'discard', mailFacts)
    const event = { target: null, taskId: null, data: { outgoingId: id } }
    expect(await changesOf(id)).toMatchObject([event, event])
  })
})

describe('a mail that somebody takes back', () => {
  it('does not wait any more when its task is cancelled', async () => {
    const { from, taskId, id, open } = await failedHalfWay()
    await cancelTask(bench.marta, taskId)
    open()
    expect(await statusTo(from)).toBe('discarded')
    expect(await timesTold(id)).toBe(2)
  })

  it('nor when the client writes again, and is answered about everything', async () => {
    const { from, messageId, taskId, id, open } = await failedHalfWay()
    await bench.arrived(writes(from, messageId))
    expect((await bench.outbox()).find((one) => one.id === id)).toMatchObject({
      status: 'discarded',
    })
    expect(await timesTold(id)).toBe(2)
    open()
    // Nobody is left half way, for whoever comes next.
    await bench.until(taskId, 'waiting_approval')
    await cancelTask(bench.marta, taskId)
  })

  it('nor when whoever wrote it writes another one in its place, and that one leaves', async () => {
    await bench.inCompany((tx) =>
      tx.update(agent).set({ autonomy: 'autonomous' }).where(eq(agent.id, support.id)),
    )
    const from = newClient()
    bench.mail.plan(from.email, REFUSED)
    bench.model(async ({ kind, parts, used }) => {
      if (kind !== 'work' || !parts.some(({ title }) => title === 'Contestar al cliente')) return
      const threadId = parts.find((part) => part.kind === 'reading')?.sourceId ?? ''
      const says = (body: string) => uses('mail.reply', { threadId, body, reason: 'Ha escrito.' })
      if (used.length === 0) return says('Hola, Inés.')
      if (used.length > 1) return finishes('Hecho.')
      await expect.poll(() => mailTo(from).catch(() => null)).toMatchObject({ status: 'failed' })
      return says('Hola otra vez, Inés.')
    })
    try {
      const taskId = await bench.taskOf(writes(from))
      await bench.until(taskId, 'done')
      await expect.poll(() => statusTo(from)).toBe('sent')
      const mails = (await bench.outbox()).filter(({ message }) => message.to === from.email)
      const first = mails.find(({ status }) => status === 'discarded')
      expect(mails).toHaveLength(2)
      expect(await timesTold(first?.id ?? '')).toBe(2)
      // With the change itself, and not by whoever came next.
      const { rows } = await admin.query(
        `SELECT event.xmin = outbox.xmin AS "isOne" FROM outbox JOIN event ON event.org_id = outbox.org_id
           AND event.type = 'mail.changed' AND event.data ->> 'outgoingId' = outbox.id::text
         WHERE outbox.id = $1 ORDER BY event.seq`,
        [first?.id],
      )
      expect(rows.map(({ isOne }) => isOne)).toEqual([false, true])
      const inbox = bench.mail.inbox.filter(({ to }) => to === from.email)
      expect(inbox.map(({ text }) => text.includes('Hola otra vez'))).toEqual([true])
    } finally {
      await bench.inCompany((tx) =>
        tx.update(agent).set({ autonomy: 'supervised' }).where(eq(agent.id, support.id)),
      )
    }
  })
})

describe('a mail that a stop holds back', () => {
  it('waits for somebody from when its agent is stopped until it is let go, if its task is over', async () => {
    const { id } = await forLater()
    await stop(true)
    expect(await timesTold(id)).toBe(1)
    await stop(false)
    expect(await timesTold(id)).toBe(2)
    await stop(true, 'organization')
    expect(await timesTold(id)).toBe(3)
    // Another stop on top of that one changes nothing.
    await stop(true, 'department')
    await stop(false, 'organization')
    expect(await timesTold(id)).toBe(3)
    await resolve(id, 'discard')
    await stop(false, 'department')
    expect(await timesTold(id)).toBe(4)
  })

  it('and if it is not over, from when it is', async () => {
    const open = holdPlans()
    const from = newClient()
    bench.mail.plan(from.email, async () => {
      await stop(true)
      return POSTPONED
    })
    const taskId = await bench.taskOf(writes(from))
    await expect.poll(async () => (await bench.actionsOf(taskId)).length).toBe(1)
    await bench.decide(taskId, 'approved')
    await expect
      .poll(() => mailTo(from).catch(() => null))
      .toMatchObject({ status: 'pending', attempts: 1 })
    const { id } = await mailTo(from)
    expect(await timesTold(id)).toBe(0)
    open()
    await bench.until(taskId, 'done')
    expect(await timesTold(id)).toBe(1)
    await resolve(id, 'discard')
    await stop(false)
  })

  it('begins to wait when its agent is taken to where everything is stopped', async () => {
    const { id } = await forLater()
    await haltAgents(
      bench.marta,
      { scope: { type: 'department', id: elsewhere }, halted: true, reason: null },
      { resumeWork },
    )
    expect(await timesTold(id)).toBe(0)
    const move = async (departmentId: string) => {
      const { updatedAt, ...now } = await bench.inCompany((tx) => readAgent(tx, support.id))
      const { name, color, instructions, tools, autonomy, perTaskUsd, perDayUsd } = now
      const fields = { name, color, instructions, tools, autonomy, perTaskUsd, perDayUsd }
      const input = { ...fields, departmentId } as AgentInput
      await updateAgent(bench.marta, support.id, { ...input, basedOn: updatedAt }, dependencies)
    }
    await move(elsewhere)
    expect(await timesTold(id)).toBe(1)
    await move(support.departmentId ?? '')
    expect(await timesTold(id)).toBe(2)
    await haltAgents(
      bench.marta,
      { scope: { type: 'department', id: elsewhere }, halted: false, reason: null },
      { resumeWork },
    )
  })

  it('is told although two people make it so at once, and neither of them sees what the other does', async () => {
    const { id, taskId } = await forLater()
    const setTask = (tx: OrgTx, isOver: boolean) =>
      tx
        .update(task)
        .set({ status: isOver ? 'done' : 'working', closedAt: isOver ? sql`now()` : null })
        .where(eq(task.id, taskId))
    await bench.inCompany((tx) => setTask(tx, false))

    const { opened, open } = door()
    const { opened: isStopped, open: saysSo } = door()
    const stopping = bench.inCompany(async (tx) => {
      await tx.insert(halt).values({
        agentId: support.id,
        level: 'organization',
        haltedBy: bench.marta.actor,
        reason: null,
      })
      await tellWaiting(tx, mailFacts)
      saysSo()
      await opened
    })
    await isStopped
    const closing = bench.inCompany(async (tx) => {
      await setTask(tx, true)
      await tellWaiting(tx, mailFacts)
    })
    await untilWaiting(bench.test, 1, closing)
    open()
    await Promise.all([stopping, closing])
    expect(await timesTold(id)).toBe(1)
    await resolve(id, 'discard')
    await stop(false)
  })
})

it('nobody can hold the events of a company without saying which', async () => {
  const app = await bench.test.connect('app')
  await expect(app.query('SELECT app.hold_events()')).rejects.toThrow(/needs a company/)
  await app.end()
})

// The last one: nobody answers anybody after it.
it('a mail whose agent is deleted begins to wait, and leaves when somebody says so and nothing stops it', async () => {
  const { from, id } = await forLater()
  await deleteAgent(bench.marta, support.id, dependencies)
  expect(await timesTold(id)).toBe(1)
  await stop(true, 'organization')
  await stop(true, 'department')
  // It waits for something else now, and whoever had it in front has to see that.
  await resolve(id, 'retry')
  expect(await timesTold(id)).toBe(2)
  await stop(false, 'organization')
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect(await statusTo(from)).toBe('pending')
  // There is no agent left in that department to be let go, and it leaves all the same.
  await stop(false, 'department')
  await expect.poll(() => statusTo(from)).toBe('sent')
  expect(await changesOf(id)).toMatchObject([
    { target: null, taskId: expect.any(String) },
    { target: null },
    { target: null },
  ])
})

const dependencies: AgentDependencies = {
  accountNames: async () => [],
  leavePlan: async () => {},
  workOfAgent,
  resumeWork,
}
