import type pg from 'pg'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { type MailBench, openMailBench } from './mail-bench.ts'
import { finishes, textsOf } from './task-bench.ts'
import { door, untilWaiting } from './waiting.ts'

// The client writes again while somebody decides about the answer to what they had said before (spec 302). Either that
// answer leaves, and what is new is answered apart, or it is taken back, and both are answered together. Never the two
// by halves: one that nobody gets, or one that somebody let go and is no longer about what they have said.

let bench: MailBench
let admin: pg.Client
beforeAll(async () => {
  bench = await openMailBench({ waitsMs: [0] })
  admin = await bench.test.connect('admin')
})
afterAll(() => bench?.close())
/** What has been left closed would hold back whoever comes next, also when a test fails half way. */
const closed: (() => void)[] = []
const gate = () => {
  const one = door()
  closed.push(one.open)
  return one
}
afterEach(() => {
  for (const open of closed.splice(0)) open()
  bench.model(() => undefined)
  bench.mail.remembers = true
  vi.restoreAllMocks()
})

let many = 0
const newClient = () => ({ name: 'Inés Vidal', email: `ines-${++many}@otra-vez.example` })
type Client = ReturnType<typeof newClient>
const sentTo = ({ email }: Client) => bench.mail.inbox.filter(({ to }) => to === email)
/** What they write, as the answer to what they had written before. */
const says = (from: Client, text: string, after?: string) =>
  bench.write({
    from,
    subject: after ? 'Re: Aire' : 'Aire',
    text,
    headers: after ? { 'In-Reply-To': `<${after}>` } : {},
  })
const FIRST = 'El aire no enfría.'
const SECOND = 'Se me olvidaba: el aire que no enfría es el de la sala de máquinas.'

/** Somebody who has written, whose answer waits for a person. */
async function proposed(from = newClient()) {
  const first = says(from, FIRST)
  const taskId = await bench.taskOf(first)
  await bench.until(taskId, 'waiting_approval')
  const [action, ...more] = await bench.actionsOf(taskId)
  if (!action || more.length > 0) throw new Error('No hay una sola respuesta propuesta')
  return { from, first, taskId, action }
}
const actionOf = async (taskId: string, id: string) =>
  (await bench.actionsOf(taskId)).find((action) => action.id === id)
const mailOf = async (id: string) =>
  (await bench.outbox()).find(({ actionId }) => actionId === id) ?? null
/** What is proposed once what is new has been read, when there is nothing else to wait for. */
async function nextOf(taskId: string, before: string) {
  const isNew = async () =>
    (await bench.actionsOf(taskId)).filter((one) => one.id !== before && one.status === 'pending')
  await expect.poll(async () => (await isNew()).length).toBe(1)
  await bench.until(taskId, 'waiting_approval')
  const [next, ...more] = await isNew()
  if (!next || more.length > 0) throw new Error('No hay una sola respuesta nueva')
  return next
}
const isAnswering = ({ parts }: { parts: { title: string }[] }) =>
  parts.some(({ title }) => title === 'Contestar al cliente')
/** What whoever answers has in front, each time. */
const answersOf = (taskId: string) =>
  // Once each time, and not with every tool that it uses.
  bench.turnsOf(taskId, 'work').filter((turn) => isAnswering(turn) && turn.used.length === 0)
const givenTo = (taskId: string, kind: string) =>
  answersOf(taskId).map((turn) => textsOf(turn, kind))

/** With the task in our hands nobody goes on: whoever wants it waits in line, and it is known in which order. */
async function inLine(taskId: string, ...all: (() => Promise<unknown>)[]) {
  const own = await bench.test.connect('admin')
  await own.query('BEGIN')
  await own.query('SELECT FROM task WHERE id = $1 FOR UPDATE', [taskId])
  const started: Promise<unknown>[] = []
  for (const [index, start] of all.entries()) {
    started.push(start().catch((error: unknown) => error))
    await untilWaiting(bench.test, index + 1)
  }
  await own.query('COMMIT')
  await own.end()
  return Promise.all(started)
}

describe('before anybody has decided', () => {
  it('what was proposed is taken back, and both things are answered together', async () => {
    const { from, first, taskId, action } = await proposed()
    const second = says(from, SECOND, first)
    expect(await bench.taskOf(second)).toBe(taskId)
    const next = await nextOf(taskId, action.id)
    expect(await actionOf(taskId, action.id)).toMatchObject({
      status: 'withdrawn',
      decidedBy: { type: 'system' },
      outcome: null,
    })
    // It is not that somebody has got there first: nobody can let it go any more.
    await expect(bench.decideOn(action, 'approved')).rejects.toMatchObject({ code: 'conflict' })
    const why = await admin.query(
      `SELECT details FROM audit_log WHERE subject ->> 'id' = $1 AND action = 'approval.withdrawn'`,
      [action.id],
    )
    expect(JSON.stringify(why.rows)).toContain('El cliente ha vuelto a escribir')

    expect(givenTo(taskId, 'reading').map(({ length }) => length)).toEqual([1, 2])
    expect(givenTo(taskId, 'task').at(-1)?.[0]).toContain(
      'A lo de antes no se le ha contestado todavía',
    )
    await bench.decideOn(next, 'approved')
    await bench.until(taskId, 'done')
    await expect.poll(() => sentTo(from)).toHaveLength(1)
    expect(sentTo(from)[0]?.answers?.messageId).toBe(`<${second}>`)
    expect(await mailOf(action.id)).toBeNull()
  })

  it('what was being written is not proposed: it would answer less than what they have said', async () => {
    const { opened, open } = gate()
    const refused: unknown[] = []
    bench.model(async (turn) => {
      if (turn.kind !== 'work' || !isAnswering(turn)) return
      refused.push(...turn.used.map(({ failed }) => failed))
      if (turn.parts.filter(({ kind }) => kind === 'reading').length === 1) await opened
      return turn.used.some(({ failed }) => failed) ? finishes('No le he contestado.') : undefined
    })
    const from = newClient()
    const first = says(from, FIRST)
    const taskId = await bench.taskOf(first)
    await expect.poll(() => answersOf(taskId).length).toBe(1)
    const second = says(from, SECOND, first)
    await bench.arrived(second)
    open()
    await expect.poll(async () => (await bench.actionsOf(taskId)).length).toBe(1)
    const next = await nextOf(taskId, '')
    expect(refused.filter(Boolean)).toEqual([expect.stringMatching(/ha vuelto a escribir/)])
    await bench.decideOn(next, 'approved')
    await bench.until(taskId, 'done')
    await expect.poll(() => sentTo(from)).toHaveLength(1)
    expect(sentTo(from)[0]?.answers?.messageId).toBe(`<${second}>`)
  })

  it('and if what they say now needs no answer, what they had said before still gets one', async () => {
    const { from, first, taskId, action } = await proposed()
    says(from, 'Haz clic aquí y suscríbete a nuestra oferta exclusiva.', first)
    const next = await nextOf(taskId, action.id)
    expect(await actionOf(taskId, action.id)).toMatchObject({ status: 'withdrawn' })
    await bench.decideOn(next, 'approved')
    await bench.until(taskId, 'done')
    await expect.poll(() => sentTo(from)).toHaveLength(1)
    expect(await bench.actionsOf(taskId)).toHaveLength(2)
  })

  it('what somebody said when they turned it down is not lost with it', async () => {
    const { from, first, taskId, action } = await proposed()
    const { opened, open } = gate()
    bench.model(async (turn) => {
      if (turn.kind === 'work' && isAnswering(turn) && turn.used.length === 0) await opened
      return undefined
    })
    await bench.decideOn(action, 'rejected', 'Trátale de usted.')
    await expect.poll(() => answersOf(taskId).length).toBeGreaterThan(1)
    await bench.arrived(says(from, SECOND, first))
    open()
    await nextOf(taskId, action.id)
    // Whoever was writing it again had it, and so has whoever does it for both things.
    expect(givenTo(taskId, 'note').at(-1)).toEqual([expect.stringContaining('Trátale de usted.')])
    expect(givenTo(taskId, 'reading').at(-1)).toHaveLength(2)
  })
})

describe('just as somebody lets the answer go', () => {
  it('first they let it go, and then the client writes: it is taken back before it leaves', async () => {
    const { from, first, taskId, action } = await proposed()
    let second = ''
    const [decided] = await inLine(
      taskId,
      () => bench.decideOn(action, 'approved'),
      async () => {
        second = says(from, SECOND, first)
        await bench.arrived(second)
      },
    )
    expect(decided).not.toBeInstanceOf(Error)
    await bothTogether({ from, taskId, action, second })
  })

  it('first the client writes: whoever was about to let it go is told that it is not there any more', async () => {
    const { from, first, taskId, action } = await proposed()
    let second = ''
    const [, decided] = await inLine(
      taskId,
      async () => {
        second = says(from, SECOND, first)
        await bench.arrived(second)
      },
      () => bench.decideOn(action, 'approved'),
    )
    expect(decided).toMatchObject({ code: 'conflict', message: expect.stringMatching(/retirado/) })
    await bothTogether({ from, taskId, action, second })
  })

  it('whoever gets there first, it is one thing or the other', async () => {
    const ways = new Set<string>()
    for (let times = 0; times < 12; times++) {
      const { from, first, taskId, action } = await proposed()
      const decided = bench.decideOn(action, 'approved').catch((error: unknown) => error)
      // From before it is decided to after it has left.
      await new Promise((resolve) => setTimeout(resolve, times * 12))
      const second = says(from, SECOND, first)
      // With the answer gone there is nothing else to do in that task: it may be over, and then it is for another one.
      const its = await bench.taskOf(second)
      if (its !== taskId) await bench.until(taskId, 'done')
      await decided
      const next = await nextOf(its, action.id)
      const row = await actionOf(taskId, action.id)
      ways.add(row?.status ?? '')
      if (row?.status === 'withdrawn') {
        expect(its).toBe(taskId)
        await bothTogether({ from, taskId, action, second, next })
        continue
      }
      expect(row).toMatchObject({ status: 'approved', outcome: 'done' })
      await expect.poll(async () => (await mailOf(action.id))?.status).toBe('sent')
      expect(sentTo(from).map(({ answers }) => answers?.messageId)).toEqual([`<${first}>`])
      await letGo(its, next)
      await expect.poll(() => sentTo(from)).toHaveLength(2)
      expect(sentTo(from)[1]?.answers?.messageId).toBe(`<${second}>`)
    }
    // Otherwise it would have looked at one of them only.
    expect([...ways].toSorted()).toEqual(['approved', 'withdrawn'])
  }, 60_000)

  /** The old one does not leave, and the new one is about both things. */
  async function bothTogether({
    from,
    taskId,
    action,
    second,
    next,
  }: {
    from: Client
    taskId: string
    action: { id: string }
    second: string
    next?: Awaited<ReturnType<typeof nextOf>>
  }) {
    const asked = next ?? (await nextOf(taskId, action.id))
    expect(await actionOf(taskId, action.id)).toMatchObject({ status: 'withdrawn', outcome: null })
    expect([null, 'discarded']).toContain((await mailOf(action.id))?.status ?? null)
    await bench.decideOn(asked, 'approved')
    await bench.until(taskId, 'done')
    await expect.poll(() => sentTo(from)).toHaveLength(1)
    expect(sentTo(from)[0]?.answers?.messageId).toBe(`<${second}>`)
  }
})

/** Lets it go, also if it has to be looked at again because what the code adds has changed meanwhile. */
async function letGo(taskId: string, action: Awaited<ReturnType<typeof nextOf>>) {
  await bench.decideOn(action, 'approved')
  const status = async () => (await actionOf(taskId, action.id))?.outcome ?? ''
  const isReplaced = async () => (await actionOf(taskId, action.id))?.status === 'superseded'
  await expect.poll(async () => (await status()) !== '' || (await isReplaced())).toBe(true)
  if (await isReplaced()) await bench.decideOn(await nextOf(taskId, action.id), 'approved')
  await bench.until(taskId, 'done')
}

describe('when somebody had let it go', () => {
  /** Another step keeps the task open: the work that comes out of the mail goes on for longer than its answer. */
  const keepingItOpen = () => {
    const { opened, open } = gate()
    bench.model(async ({ kind }) => {
      if (kind === 'plan') await opened
      return undefined
    })
    return open
  }
  const proposedMeanwhile = async () => {
    const from = newClient()
    const first = says(from, FIRST)
    const taskId = await bench.taskOf(first)
    await expect.poll(async () => (await bench.actionsOf(taskId)).length).toBe(1)
    const [action] = await bench.actionsOf(taskId)
    if (!action) throw new Error('No hay respuesta')
    return { from, first, taskId, action }
  }

  it('and it had not left yet, it does not leave', async () => {
    const open = keepingItOpen()
    const { from, first, taskId, action } = await proposedMeanwhile()
    bench.mail.plan(from.email, { outcome: 'postponed', reason: 'Ahora no lo aceptan.' })
    await bench.decideOn(action, 'approved')
    await expect.poll(async () => (await mailOf(action.id))?.attempts).toBe(1)
    await expect.poll(async () => (await mailOf(action.id))?.status).toBe('pending')
    const second = says(from, SECOND, first)
    await bench.arrived(second)
    expect(await mailOf(action.id)).toMatchObject({ status: 'discarded' })
    expect(await actionOf(taskId, action.id)).toMatchObject({ status: 'withdrawn', outcome: null })
    open()
    await bench.decideOn(await nextOf(taskId, action.id), 'approved')
    await bench.until(taskId, 'done')
    await expect.poll(() => sentTo(from)).toHaveLength(1)
    expect(sentTo(from)[0]?.answers?.messageId).toBe(`<${second}>`)
    // And as nobody has got the first one, this is the one that says who writes.
    expect(sentTo(from)[0]?.text).toContain('inteligencia artificial')
  })

  it('and it was leaving right then, it leaves, and what is new is answered apart', async () => {
    const open = keepingItOpen()
    const { from, first, taskId, action } = await proposedMeanwhile()
    const sending = gate()
    let isSending = false
    bench.mail.plan(from.email, async () => {
      isSending = true
      await sending.opened
      return { outcome: 'delivered' }
    })
    await bench.decideOn(action, 'approved')
    await expect.poll(() => isSending).toBe(true)
    const second = says(from, SECOND, first)
    await bench.arrived(second)
    expect(await actionOf(taskId, action.id)).toMatchObject({ status: 'approved', outcome: 'done' })
    sending.open()
    await expect.poll(async () => (await mailOf(action.id))?.status).toBe('sent')
    open()
    const next = await nextOf(taskId, action.id)
    expect(givenTo(taskId, 'task').at(-1)?.[0]).toContain('A lo de antes ya se le ha contestado')
    await letGo(taskId, next)
    await expect.poll(() => sentTo(from)).toHaveLength(2)
    expect(sentTo(from).map(({ answers }) => answers?.messageId)).toEqual([
      `<${first}>`,
      `<${second}>`,
    ])
  })

  it('and nobody can tell whether it got there, it is neither sent again nor forgotten', async () => {
    const open = keepingItOpen()
    const { from, first, taskId, action } = await proposedMeanwhile()
    bench.mail.remembers = false
    bench.mail.plan(from.email, { outcome: 'unknown' })
    await bench.decideOn(action, 'approved')
    await expect.poll(async () => (await mailOf(action.id))?.status).toBe('doubtful')
    const second = says(from, SECOND, first)
    await bench.arrived(second)
    open()
    await letGo(taskId, await nextOf(taskId, action.id))
    await expect.poll(() => sentTo(from)).toHaveLength(1)
    expect(sentTo(from)[0]?.answers?.messageId).toBe(`<${second}>`)
    expect(await mailOf(action.id)).toMatchObject({
      status: 'doubtful',
      attempts: 1,
      unwanted: false,
    })
  })

  it('and its task was over, it leaves all the same, and another one answers what is new', async () => {
    const { from, first, taskId, action } = await proposed()
    bench.mail.plan(from.email, { outcome: 'postponed', reason: 'Ahora no lo aceptan.' })
    await bench.decideOn(action, 'approved')
    await bench.until(taskId, 'done')
    await expect.poll(async () => (await mailOf(action.id))?.attempts).toBe(1)
    const second = says(from, SECOND, first)
    const other = await bench.taskOf(second)
    expect(other).not.toBe(taskId)
    await nextOf(other, '')
    expect(await actionOf(taskId, action.id)).toMatchObject({ status: 'approved', outcome: 'done' })
    await expect.poll(() => sentTo(from), { timeout: 15_000 }).toHaveLength(1)
    expect(sentTo(from)[0]?.answers?.messageId).toBe(`<${first}>`)
  }, 30_000)
})

describe('what does not take it back', () => {
  it('is what a machine sends, or what comes from somebody else or in another thread', async () => {
    const { from, first, taskId, action } = await proposed()
    const automatic = bench.write({
      from,
      subject: 'Fuera de la oficina',
      text: 'Vuelvo el lunes.',
      headers: { 'In-Reply-To': `<${first}>`, 'Auto-Submitted': 'auto-replied' },
    })
    const somebodyElse = says(newClient(), 'No le contestéis.', first)
    const anotherThread = says(from, 'Y otra cosa: quiero una oferta.')
    for (const messageId of [automatic, somebodyElse, anotherThread]) await bench.arrived(messageId)
    await bench.until(await bench.taskOf(somebodyElse), 'waiting_approval')
    await bench.until(await bench.taskOf(anotherThread), 'waiting_approval')
    expect(await actionOf(taskId, action.id)).toMatchObject({ status: 'pending' })
    await bench.decideOn(action, 'approved')
    await expect.poll(() => sentTo(from)).toHaveLength(1)
  })

  it('is a mail that could not be saved: what was waiting goes on waiting', async () => {
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { from, first, taskId, action } = await proposed()
    await admin.query(`CREATE FUNCTION public.no_saving() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'no se guarda'; END $$`)
    await admin.query(`CREATE TRIGGER no_saving BEFORE INSERT ON mail_message
      FOR EACH ROW WHEN (NEW.from_email = '${from.email}') EXECUTE FUNCTION public.no_saving()`)
    says(from, SECOND, first)
    await expect
      .poll(() => reported.mock.calls.flat().join(' '))
      .toContain('se queda fuera hasta el próximo arranque')
    await admin.query('DROP FUNCTION public.no_saving CASCADE')
    expect(await actionOf(taskId, action.id)).toMatchObject({ status: 'pending' })
    await bench.decideOn(action, 'approved')
    await bench.until(taskId, 'done')
    await expect.poll(() => sentTo(from)).toHaveLength(1)
  })
})
