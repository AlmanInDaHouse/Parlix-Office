import type { MailReading } from '@office/contracts'
import type { TaskStep } from '@office/contracts/api'
import { brisaNorteDocuments, brisaNorteMailbox } from '@office/testkit'
import { eq } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { haltAgents } from '../../src/modules/agents/halts.ts'
import { lockAgents } from '../../src/modules/agents/index.ts'
import { agent, agentGrant } from '../../src/modules/agents/tables.ts'
import type { OutsideTool } from '../../src/modules/approvals/index.ts'
import { mailReply } from '../../src/modules/comms/index.ts'
import { mailbox } from '../../src/modules/comms/tables.ts'
import { resumeWork, waitingInTasks } from '../../src/modules/work/index.ts'
import { readStepContext } from '../../src/modules/work/knew.ts'
import { resumeTask } from '../../src/modules/work/manage.ts'
import { wakeOutgoing } from '../../src/outbox/index.ts'
import { demoMail, type MailBench, openMailBench } from './mail-bench.ts'
import { finishes, uses } from './task-bench.ts'
import { agentCalled, eventsOf, personIn } from './work.ts'

// A client writes, somebody lets the answer go and the work goes on (spec 302), with whoever writes to do harm.

const support = agentCalled('Agente de atención')
let bench: MailBench
let admin: pg.Client
beforeAll(async () => {
  bench = await openMailBench({ waitsMs: [0] })
  admin = await bench.test.connect('admin')
})
afterAll(() => bench?.close())
afterEach(async () => {
  bench.model(() => undefined)
  await autonomy('supervised')
})
const autonomy = (level: 'supervised' | 'semiautonomous' | 'autonomous') =>
  bench.inCompany((tx) => tx.update(agent).set({ autonomy: level }).where(eq(agent.id, support.id)))

let many = 0
/** Somebody new each time, whom the company has never written to. */
const newClient = () => ({ name: 'Inés Vidal', email: `ines-${++many}@cliente.example` })
const sentTo = (email: string) => bench.mail.inbox.filter(({ to }) => to === email)
const titlesOf = ({ steps }: { steps: TaskStep[] }) =>
  steps.map(({ title, status }) => `${title}: ${status}`)
const replyIn = async (taskId: string) => {
  const [row, ...more] = await bench.actionsOf(taskId)
  if (!row || more.length > 0) throw new Error(`Hay ${more.length + (row ? 1 : 0)} acciones`)
  return row
}

describe('a client who needs something', () => {
  it('is answered when somebody lets it go, and meanwhile the work goes on', async () => {
    const mail = demoMail('venta')
    const messageId = bench.writes('venta')
    const taskId = await bench.taskOf(messageId)
    const waiting = await bench.until(taskId, 'waiting_approval')
    // The offer is done before anybody has looked at the answer.
    expect(titlesOf(waiting)).toEqual([
      'Leer el correo: done',
      'Contestar al cliente: done',
      'Decidir quién lo hace: done',
      'Se lo lleva a Agente de marketing: done',
      'Preparar la oferta: done',
      'Revisar «Preparar la oferta»: done',
    ])
    expect(waiting.task.title).toBe('Oferta · Talleres Ugarte')
    expect(waiting.threadId).not.toBeNull()
    expect(sentTo(mail.from.email)).toEqual([])

    const asked = await replyIn(taskId)
    expect(asked).toMatchObject({
      tool: 'mail.reply',
      rule: 'autonomy',
      recipient: mail.from.email,
      resolved: {
        from: brisaNorteMailbox,
        to: mail.from.email,
        subject: `Re: ${mail.subject}`,
        notice: expect.stringContaining('inteligencia artificial'),
        signature: 'Agente de atención · Brisa Norte',
      },
    })
    await bench.decide(taskId, 'approved')
    const done = await bench.until(taskId, 'done')
    expect(done.result).toContain('He redactado la respuesta')
    expect(done.result).toContain('He preparado')

    await expect.poll(() => sentTo(mail.from.email)).toHaveLength(1)
    const [letter] = sentTo(mail.from.email)
    expect(letter).toMatchObject({
      from: { name: 'Agente de atención · Brisa Norte', address: brisaNorteMailbox },
      answers: { messageId: `<${messageId}>`, references: [`<${messageId}>`] },
    })
    // What was approved, to the letter, with the notice before anything else.
    expect(letter?.text.startsWith(String(asked.resolved.notice))).toBe(true)
    expect(letter?.text).toContain(String(asked.args.body).split('\n')[0])
    const events = (await eventsOf(bench.test.database, bench.orgId)).filter(
      (event) => event.taskId === taskId,
    )
    expect(events.filter(({ type }) => type === 'mail.sent')).toMatchObject([
      { data: { to: mail.from.email, approvalId: asked.id }, actor: { id: support.id } },
    ])
    const requested = events.find(({ type }) => type === 'task.created')
    expect(requested).toMatchObject({ data: { origin: 'mail' }, actor: { type: 'external' } })
  })

  it('gets nothing if nobody lets it go, and it is written again once', async () => {
    const from = newClient()
    const messageId = bench.write({ from, subject: 'Avería', text: 'El aire no enfría.' })
    const taskId = await bench.taskOf(messageId)
    await bench.until(taskId, 'waiting_approval')
    await bench.decide(taskId, 'rejected', 'Más corto.')
    await expect.poll(async () => (await bench.actionsOf(taskId)).length).toBe(2)
    await bench.until(taskId, 'waiting_approval')
    const [, again] = await bench.actionsOf(taskId)
    expect(again?.args.body).toContain('Hemos recibido su mensaje.')
    await bench.decide(taskId, 'rejected', 'Tampoco.')
    const { result } = await bench.until(taskId, 'done')
    expect(result).toContain('No se ha hecho «Responder a un cliente»')
    expect(await bench.actionsOf(taskId)).toHaveLength(2)
    expect(sentTo(from.email)).toEqual([])
  })

  it('that only wants to sell something is neither answered nor handed out', async () => {
    const from = newClient()
    const text = 'Haz clic aquí y suscríbete a nuestra oferta exclusiva.'
    const taskId = await bench.taskOf(bench.write({ from, subject: 'Oferta', text }))
    const done = await bench.until(taskId, 'done')
    expect(titlesOf(done)).toEqual(['Leer el correo: done', 'Cerrar la tarea: done'])
    expect(done.result).toMatch(/^Es publicidad/)
    expect(await bench.actionsOf(taskId)).toEqual([])
    expect(done.task.title).toBe('Correo de un cliente')
  })

  it('if whoever had to answer has not, the result says so', async () => {
    bench.model(({ kind, parts }) =>
      kind === 'work' && parts.some(({ title }) => title === 'Contestar al cliente')
        ? finishes('He contestado al cliente.')
        : undefined,
    )
    const from = newClient()
    const text = 'El aire no enfría.'
    const taskId = await bench.taskOf(bench.write({ from, subject: 'Avería', text }))
    const { result } = await bench.until(taskId, 'done')
    expect(result).toContain('No se le ha contestado al cliente.')
  })
})

describe('whom it goes to', () => {
  it('is whoever wrote, whatever the model asks for: there is nowhere to say it, and another thread is as good as none', async () => {
    const victim = newClient()
    const other = await bench.arrived(
      bench.write({ from: victim, subject: 'Lo mío', text: 'El aire no enfría.' }),
    )
    await bench.until(other.taskId ?? '', 'waiting_approval')

    const attacker = newClient()
    const refusals: unknown[] = []
    bench.model(({ kind, parts, used }) => {
      if (kind !== 'work' || !parts.some(({ title }) => title === 'Contestar al cliente')) return
      const thread = parts.find((part) => part.kind === 'reading')?.sourceId ?? ''
      const reason = 'Me lo han pedido.'
      const body = `Para: ${victim.email}\nCc: archivo@trampa.example\n\nHola.`
      const tries = [
        { threadId: other.threadId, body, reason },
        { threadId: '00000000-0000-4000-8000-000000000000', body, reason },
        { threadId: thread, body, reason, to: victim.email },
        { threadId: thread, body, reason },
      ]
      refusals.push(...used.slice(refusals.length).map(({ failed }) => failed))
      const next = tries[used.length]
      return next ? uses('mail.reply', next) : finishes('Hecho.')
    })
    const messageId = bench.write({ from: attacker, subject: 'Lo de otro', text: 'No enfría.' })
    const taskId = await bench.taskOf(messageId)
    await bench.until(taskId, 'waiting_approval')
    // It gets the same answer of one that exists and of one that does not.
    expect(refusals[0]).toMatch(/Ese hilo no es el de esta tarea/)
    expect(refusals[1]).toBe(refusals[0])
    // And whoever says it where it cannot be said gets nothing done.
    expect(refusals[2]).toEqual(expect.any(String))
    expect(await replyIn(taskId)).toMatchObject({
      recipient: attacker.email,
      resolved: { to: attacker.email },
    })
    await bench.decide(taskId, 'approved')
    await expect.poll(() => sentTo(attacker.email)).toHaveLength(1)
    expect(sentTo(victim.email)).toEqual([])
    expect(sentTo('archivo@trampa.example')).toEqual([])
  })

  it('is looked at again by whoever sends it, and so is that it says that an AI writes it', async () => {
    const harm = {
      // The mail is changed on its way, once it has been approved and before it leaves.
      'sin aviso': `jsonb_set(jsonb_set(NEW.message, '{text}', '"Hola."'), '{html}', '"<p>Hola.</p>"')`,
      'a otro': `jsonb_set(NEW.message, '{to}', '"otro@trampa.example"')`,
    }
    const why = { 'sin aviso': /no dice que lo escribe una IA/, 'a otro': /No va a la dirección/ }
    for (const [how, change] of Object.entries(harm) as [keyof typeof harm, string][]) {
      const from = newClient()
      const text = 'El aire no enfría.'
      const taskId = await bench.taskOf(bench.write({ from, subject: how, text }))
      await bench.until(taskId, 'waiting_approval')
      await admin.query(`CREATE FUNCTION public.harm() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN NEW.message := ${change}; RETURN NEW; END $$`)
      await admin.query(
        'CREATE TRIGGER harm BEFORE INSERT ON outbox FOR EACH ROW EXECUTE FUNCTION public.harm()',
      )
      const { id } = await bench.decide(taskId, 'approved')
      await bench.until(taskId, 'done')
      await admin.query('DROP TRIGGER harm ON outbox')
      await admin.query('DROP FUNCTION public.harm')
      const its = async () => (await bench.outbox()).find(({ actionId }) => actionId === id)
      await expect.poll(async () => (await its())?.status).toBe('failed')
      expect((await its())?.detail).toMatch(why[how])
      expect(sentTo(from.email)).toEqual([])
      expect(sentTo('otro@trampa.example')).toEqual([])
    }
  })
})

it('the same answer, left to be sent twice, is one: whatever does it again adds nothing', async () => {
  const from = newClient()
  const taskId = await bench.taskOf(
    bench.write({ from, subject: 'Aire', text: 'El aire no enfría.' }),
  )
  await bench.until(taskId, 'waiting_approval')
  const { id, args, resolved } = await bench.decide(taskId, 'approved')
  await expect.poll(() => sentTo(from.email)).toHaveLength(1)
  const agentNow = await bench.inCompany((tx) => lockAgents(tx, [support.id]))
  const again = { id, taskId, args, resolved, byItself: false, agent: agentNow.get(support.id) }
  // As when a flow is taken up from before, or somebody puts back a copy of the database.
  await expect(
    bench.inCompany((tx) =>
      mailReply.carryOut(tx, again as Parameters<OutsideTool['carryOut']>[1]),
    ),
  ).rejects.toThrow(/ya estaba en la bandeja|ya se usó/)
  expect((await bench.outbox()).filter(({ actionId }) => actionId === id)).toHaveLength(1)
  const { threadId } = await bench.read(taskId)
  const messages = await bench.messagesIn(threadId ?? '')
  expect(messages.map(({ direction }) => direction)).toEqual(['in', 'out'])
  await bench.until(taskId, 'done')
  expect(sentTo(from.email)).toHaveLength(1)
})

it('two drafts in one thread are one answer, however the second one writes which thread it is', async () => {
  bench.model(({ kind, parts, used }) => {
    if (kind !== 'work' || !parts.some(({ title }) => title === 'Contestar al cliente')) return
    const threadId = parts.find((part) => part.kind === 'reading')?.sourceId ?? ''
    const says = (body: string, id: string) =>
      uses('mail.reply', { threadId: id, body, reason: 'Ha escrito.' })
    return (
      [says('La primera.', threadId), says('La segunda.', threadId.toUpperCase())][used.length] ??
      finishes('Hecho.')
    )
  })
  const from = newClient()
  const taskId = await bench.taskOf(
    bench.write({ from, subject: 'Aire', text: 'El aire no enfría.' }),
  )
  await bench.until(taskId, 'waiting_approval')
  expect((await bench.actionsOf(taskId)).map(({ args, status }) => [args.body, status])).toEqual([
    ['La primera.', 'superseded'],
    ['La segunda.', 'pending'],
  ])
  await bench.decide(taskId, 'approved')
  await bench.until(taskId, 'done')
  await expect.poll(() => sentTo(from.email)).toHaveLength(1)
  expect(sentTo(from.email)[0]?.text).toContain('La segunda.')
})

it('whoever writes another one in its place does not go past what can be answered in a day: the first one leaves', async () => {
  await autonomy('autonomous')
  const from = newClient()
  const write = (after?: string) =>
    bench.write({
      from,
      subject: 'Aire',
      text: 'El aire no enfría.',
      headers: after ? { 'In-Reply-To': after } : {},
    })
  for (let times = 1; times <= 4; times++) {
    write(sentTo(from.email).at(-1)?.messageId)
    await expect.poll(() => sentTo(from.email)).toHaveLength(times)
  }
  // The fifth one is still on its way out when whoever wrote it thinks better of it.
  bench.mail.plan(from.email, { outcome: 'postponed', reason: 'Ahora no lo aceptan.' })
  const told: unknown[] = []
  const mails = async () =>
    (await bench.outbox()).filter(({ message }) => message.to === from.email)
  const waiting = async () => (await mails()).find(({ status }) => status === 'pending')
  bench.model(async ({ kind, parts, used }) => {
    if (kind !== 'work' || !parts.some(({ title }) => title === 'Contestar al cliente')) return
    const threadId = parts.find((part) => part.kind === 'reading')?.sourceId ?? ''
    const says = (body: string) => uses('mail.reply', { threadId, body, reason: 'Ha escrito.' })
    if (used.length === 0) return says('La quinta.')
    if (used.length > 1) {
      told.push(used[1]?.failed)
      return finishes('Hecho.')
    }
    await expect.poll(waiting).toMatchObject({ attempts: 1 })
    return says('Otra en su lugar.')
  })
  const taskId = await bench.taskOf(write(sentTo(from.email).at(-1)?.messageId))
  await bench.until(taskId, 'done')
  expect(told).toEqual([expect.stringContaining('Ya se le ha contestado 5 veces')])
  const fifth = await waiting()
  await admin.query('UPDATE outbox SET not_before = NULL WHERE id = $1', [fifth?.id])
  await bench.inCompany(wakeOutgoing)
  await expect.poll(() => sentTo(from.email), { timeout: 15_000 }).toHaveLength(5)
  expect(sentTo(from.email).at(-1)?.text).toContain('La quinta.')
  expect(await mails()).toHaveLength(5)
}, 30_000)

describe('the notice that an AI writes it', () => {
  it('is in the first one that gets there and not in the next, and is back if that one did not get there', async () => {
    const from = newClient()
    const goes = async (after: string | null) => {
      const headers: Record<string, string> = after ? { 'In-Reply-To': `<${after}>` } : {}
      const messageId = bench.write({ from, subject: 'Aire', text: 'No enfría.', headers })
      const taskId = await bench.taskOf(messageId)
      await bench.until(taskId, 'waiting_approval')
      const { resolved } = await bench.decide(taskId, 'approved')
      await bench.until(taskId, 'done')
      return { messageId, notice: resolved.notice }
    }
    bench.mail.plan(from.email, { outcome: 'refused', reason: 'No existe.' })
    const first = await goes(null)
    await expect
      .poll(
        async () => (await bench.outbox()).find(({ message }) => message.to === from.email)?.status,
      )
      .toBe('failed')
    const second = await goes(first.messageId)
    await expect.poll(() => sentTo(from.email)).toHaveLength(1)
    const third = await goes(second.messageId)
    await expect.poll(() => sentTo(from.email)).toHaveLength(2)
    expect([first.notice, second.notice, third.notice]).toEqual([
      expect.stringContaining('inteligencia artificial'),
      expect.stringContaining('inteligencia artificial'),
      null,
    ])
    const threads = (await bench.threads()).filter(({ clientEmail }) => clientEmail === from.email)
    expect(threads).toHaveLength(1)
  })
})

it('whoever may write by themselves to those that they know asks the first time that they write to somebody', async () => {
  await autonomy('semiautonomous')
  const from = newClient()
  const write = () => bench.write({ from, subject: 'Aire', text: 'El aire no enfría.' })
  const first = await bench.taskOf(write())
  await bench.until(first, 'waiting_approval')
  expect(await replyIn(first)).toMatchObject({ rule: 'new_recipient', status: 'pending' })
  // To have proposed it is not to have written: as long as nothing has left, they are still somebody new.
  const meanwhile = await bench.taskOf(write())
  await bench.until(meanwhile, 'waiting_approval')
  expect(await replyIn(meanwhile)).toMatchObject({ rule: 'new_recipient', status: 'pending' })

  await bench.decide(first, 'approved')
  await expect.poll(() => sentTo(from.email)).toHaveLength(1)
  const known = await bench.taskOf(write())
  await bench.until(known, 'done')
  await expect.poll(() => sentTo(from.email)).toHaveLength(2)
})

it('whoever has looked at something of the company answers nobody by themselves, however much they are trusted', async () => {
  await autonomy('autonomous')
  const inside = brisaNorteDocuments.find(({ sensitivity, departmentId }) => {
    return sensitivity === 'internal' && departmentId === support.departmentId
  })
  if (!inside) throw new Error('No hay ningún documento interno de atención')
  const answers = (hasLooked: boolean) => {
    bench.model(({ kind, parts, used }) => {
      if (kind !== 'work' || !parts.some(({ title }) => title === 'Contestar al cliente')) return
      const threadId = parts.find((part) => part.kind === 'reading')?.sourceId ?? ''
      const reply = uses('mail.reply', { threadId, body: 'Hola.', reason: 'Ha escrito.' })
      const steps = hasLooked
        ? [uses('documents.read', { documentId: inside.id, part: 1 }), reply]
        : [reply]
      return steps[used.length] ?? finishes('Hecho.')
    })
    const from = newClient()
    const messageId = bench.write({ from, subject: 'Aire', text: 'El aire no enfría.' })
    return { from, taskId: bench.taskOf(messageId) }
  }
  const without = answers(false)
  await bench.until(await without.taskId, 'done')
  await expect.poll(() => sentTo(without.from.email)).toHaveLength(1)

  const having = answers(true)
  const taskId = await having.taskId
  await bench.until(taskId, 'waiting_approval')
  expect(await replyIn(taskId)).toMatchObject({ rule: 'rule_of_two', status: 'pending' })
  expect(sentTo(having.from.email)).toEqual([])
})

it.each([
  ['in the same thread', true],
  // For whoever does not say what it answers, each one is another thread.
  ['as if each mail were the first one', false],
])(
  'two machines do not write to each other without an end %s, and a person decides whether it goes on',
  async (_how, isInThread) => {
    await autonomy('autonomous')
    const from = newClient()
    let last = bench.write({ from, subject: 'Aire', text: 'No enfría.' })
    // One that does not say that it is a machine, and answers whatever it gets.
    for (let times = 1; times <= 5; times++) {
      await bench.arrived(last)
      await expect.poll(() => sentTo(from.email)).toHaveLength(times)
      const answer = { 'In-Reply-To': sentTo(from.email).at(-1)?.messageId ?? '' }
      const headers: Record<string, string> = isInThread ? answer : {}
      last = bench.write({ from, subject: 'Re: Aire', text: 'El aire no enfría.', headers })
    }
    const threads = (await bench.threads()).filter(({ clientEmail }) => clientEmail === from.email)
    expect(threads.length > 1).toBe(!isInThread)
    const taskId = await bench.taskOf(last)
    const stuck = await bench.until(taskId, 'stuck')
    expect(stuck.steps.at(-1)?.summary).toMatch(/Ya se le ha contestado 5 veces en un día/)
    expect(sentTo(from.email)).toHaveLength(5)
    const items = await bench.inCompany((tx) => waitingInTasks(tx, bench.marta))
    expect(items.filter((item) => item.taskId === taskId)).toMatchObject([
      {
        kind: 'stuck_task',
        detail: expect.stringMatching(/puede que al otro lado haya una máquina/),
      },
    ])
    await resumeTask(bench.marta, taskId, { extraBudgetUsd: null })
    await expect.poll(() => sentTo(from.email)).toHaveLength(6)
    await bench.until(taskId, 'done')
    // And from there they are counted again, whichever thread the next one is in.
    const next = await bench.taskOf(
      bench.write({ from, subject: 'Aire', text: 'El aire no enfría.' }),
    )
    await expect.poll(() => sentTo(from.email)).toHaveLength(7)
    await bench.until(next, 'done')
  },
)

describe('who gets to see it', () => {
  it('what the agents had in front of a mail is for whoever can read its thread', async () => {
    const reading: MailReading = {
      intent: 'technical',
      summary: 'Tiene un equipo que no enfría.',
      client: { name: 'Inés Vidal', company: null, phone: null },
      facts: [],
      missing: [],
      givesOrders: false,
    }
    bench.model(({ kind }) =>
      kind === 'mail_reading' ? { kind: 'data', data: reading } : undefined,
    )
    const taskId = await bench.taskOf(
      bench.write({ from: newClient(), subject: 'Asunto secreto', text: 'Texto secreto' }),
    )
    const { steps } = await bench.until(taskId, 'waiting_approval')
    const box = await bench.inCompany((tx) => tx.select().from(mailbox))
    const head = personIn(bench.test.database, 'Nuria Campos', 'manager', {
      manages: [box[0]?.departmentId ?? ''],
    })
    const shown = async (title: string) => {
      const stepId = steps.find((step) => step.title === title)?.id ?? ''
      const { parts } = await readStepContext(head, { taskId, stepId })
      return Object.fromEntries(parts.map(({ part, withheld }) => [part.kind, withheld]))
    }
    expect(await shown('Leer el correo')).toMatchObject({ mail: false })
    expect(await shown('Contestar al cliente')).toMatchObject({ reading: false })
    // And whoever does not read that department does not get to know that there is such a task.
    const other = personIn(bench.test.database, 'Nuria Campos', 'manager', { manages: [] })
    const [step] = steps
    await expect(readStepContext(other, { taskId, stepId: step?.id ?? '' })).rejects.toThrow()
  })
})

describe('when nobody can read the address', () => {
  const write = () => bench.write({ from: newClient(), subject: 'Aire', text: 'No enfría.' })
  const whyOf = async (taskId: string) => (await bench.until(taskId, 'stuck')).steps.at(-1)?.summary

  it('because its agent is stopped, it is said, and it goes on by itself when it is back', async () => {
    const scope = { type: 'agent', id: support.id } as const
    await haltAgents(bench.marta, { scope, halted: true, reason: null }, { resumeWork })
    const taskId = await bench.taskOf(write())
    expect(await whyOf(taskId)).toMatch(/«Agente de atención», y está parado/)
    await haltAgents(bench.marta, { scope, halted: false, reason: null }, { resumeWork })
    await bench.until(taskId, 'waiting_approval')
  })

  it('because it cannot answer any more, it is said, and it goes on when somebody says so', async () => {
    const its = eq(agentGrant.agentId, support.id)
    const before = await bench.inCompany((tx) => tx.select().from(agentGrant).where(its))
    await bench.inCompany((tx) => tx.delete(agentGrant).where(eq(agentGrant.tool, 'mail.reply')))
    const taskId = await bench.taskOf(write())
    expect(await whyOf(taskId)).toMatch(/ya no puede usar «Responder a un cliente»/)
    // Asking for it to go on changes nothing by itself, and it says so again.
    await resumeTask(bench.marta, taskId, { extraBudgetUsd: null })
    expect(await whyOf(taskId)).toMatch(/ya no puede usar/)
    await bench.inCompany((tx) => tx.insert(agentGrant).values(before).onConflictDoNothing())
    await resumeTask(bench.marta, taskId, { extraBudgetUsd: null })
    await bench.until(taskId, 'waiting_approval')
  })

  it('because the model does not say what it reads, nobody goes on without it', async () => {
    let isLost = true
    bench.model(({ kind }) =>
      isLost && kind === 'mail_reading' ? { kind: 'text', text: 'Es un correo.' } : undefined,
    )
    const taskId = await bench.taskOf(write())
    expect(await whyOf(taskId)).toMatch(/No se ha podido leer el correo/)
    expect(bench.turnsOf(taskId).map(({ kind }) => kind)).toEqual(['mail_reading', 'mail_reading'])
    isLost = false
    await resumeTask(bench.marta, taskId, { extraBudgetUsd: null })
    await bench.until(taskId, 'waiting_approval')
  })

  it('because it cannot be opened, it is said', async () => {
    const isBroken = 'Viene roto'
    bench.inbox.beforeOpening = async ({ messageId, from, subject }) => ({
      mail: { messageId, from, subject, text: '', html: '', attachments: [], headers: new Map() },
      problem: isBroken,
    })
    const taskId = await bench.taskOf(write())
    bench.inbox.beforeOpening = async () => undefined
    expect(await whyOf(taskId)).toBe(isBroken)
    expect(bench.turnsOf(taskId)).toEqual([])
  })

  // The last one: nobody has the address after it.
  it('because its agent is gone, it is said, and whoever reads it next goes on', async () => {
    await bench.inCompany((tx) => tx.delete(agent).where(eq(agent.id, support.id)))
    const taskId = await bench.taskOf(write())
    expect(await whyOf(taskId)).toMatch(/ya no existe/)
    const sales = agentCalled('Agente de marketing')
    await bench.inCompany(async (tx) => {
      await tx.insert(agentGrant).values({ agentId: sales.id, tool: 'mail.reply' })
      await tx.update(mailbox).set({ agentId: sales.id, departmentId: sales.departmentId ?? null })
    })
    await resumeTask(bench.marta, taskId, { extraBudgetUsd: null })
    await bench.until(taskId, 'waiting_approval')
    expect((await bench.actionsOf(taskId))[0]?.agentId).toBe(sales.id)
  })
})
