import { setTimeout as wait } from 'node:timers/promises'
import type { AgentLive } from '@office/contracts/api'
import { brisaNorteDocuments } from '@office/testkit'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { haltAgents } from '../../src/modules/agents/halts.ts'
import { listAgentsLive, readContext } from '../../src/modules/agents/index.ts'
import { usage } from '../../src/modules/agents/tables.ts'
import { resumeWork, workOfAgent } from '../../src/modules/work/index.ts'
import { task, taskRound } from '../../src/modules/work/tables.ts'
import { addAgent } from './agents.ts'
import {
  finishes,
  openTaskBench,
  plansFor,
  says,
  type TaskBench,
  USD_PER_CALL,
  uses,
} from './task-bench.ts'
import { door, untilWaiting } from './waiting.ts'
import {
  agentCalled,
  eventsOf,
  expectEventsTellItAll,
  isStep,
  orchestrator,
  stepsOf,
} from './work.ts'

// How a task goes from being asked for to being done (spec 203), with a worker and the simulated model.

let bench: TaskBench
let before: AgentLive[]
/** To get in the way of somebody, and to look at what is nobody else's business. */
let admin: Awaited<ReturnType<TaskBench['test']['connect']>>
beforeAll(async () => {
  bench = await openTaskBench()
  admin = await bench.test.connect('admin')
  before = await bench.inCompany(listAgentsLive)
})
afterEach(() => bench.model(() => undefined))
afterAll(async () => {
  await admin?.end()
  await bench?.close()
})

const OFFER = 'Prepara una oferta para climatizar un local de 60 m² con falso techo.'
const BILL = 'Mira qué vencimiento tiene la factura de la tarifa.'
const [marketing, accounts, support] = [
  agentCalled('Agente de marketing'),
  agentCalled('Agente de administración'),
  agentCalled('Agente de atención'),
]
const nowOf = async (agentId: string) =>
  (await bench.inCompany(listAgentsLive)).find((agent) => agent.agentId === agentId)
const steps = (taskId: string) => stepsOf(bench.test.database, bench.orgId, taskId)
const halt = (halted: boolean, scope: Parameters<typeof haltAgents>[1]['scope']) =>
  haltAgents(bench.marta, { scope, halted, reason: null }, { resumeWork })

it('cannot spend more than the company lets a task spend, and says how much that is', async () => {
  const { message } = await bench.ask(OFFER, { budgetUsd: 0.26 }).then(
    () => ({ message: '' }),
    (error: Error) => error,
  )
  expect(message).toBe('Como mucho, 0,25 $: es el tope de la empresa por tarea.')
})

it('answers at once, begins within two seconds, and ends with everybody back at their desk', async () => {
  const thinking = door()
  bench.model(async () => void (await thinking.opened))
  const taskId = await bench.ask(OFFER)
  expect((await bench.read(taskId)).task).toMatchObject({ status: 'queued', title: OFFER })
  await expect
    .poll(async () => (await bench.read(taskId)).task.status, { timeout: 2000 })
    .toBe('working')
  expect(await nowOf(orchestrator.id)).toMatchObject({ state: 'working', taskId })
  thinking.open()

  const { task: card, ...detail } = await bench.until(taskId, 'done')
  expect(await bench.kindsOf(taskId)).toEqual([
    'plan done',
    'assign done',
    'work done',
    'review done',
    'close done',
  ])
  expect(card).toMatchObject({ assignee: null, departmentIds: [marketing.departmentId] })
  expect(detail.request).toEqual({ text: OFFER, trusted: true })
  // Nobody said how much: what the company lets each one spend.
  expect(detail.budgetUsd).toBe(0.25)
  expect(detail.result).toContain('He preparado')
  expect(detail.documentIds).toHaveLength(1)
  // What each step has cost, and what all of them have.
  const calls = bench.turnsOf(taskId).length
  expect(detail.spentUsd).toBeCloseTo(calls * 0.001, 6)
  expect(detail.steps.reduce((sum, { costUsd }) => sum + costUsd, 0)).toBeCloseTo(calls * 0.001, 6)
  expect(detail.steps.map(({ hasContext }) => hasContext)).toEqual([true, false, true, true, false])

  const events = await eventsOf(bench.test.database, bench.orgId)
  const ofMarketing = events.flatMap((event) =>
    event.type === 'agent.state' && event.target.id === marketing.id ? [event.data.state] : [],
  )
  expect(ofMarketing).toEqual(['working', 'done', 'idle'])
  // It takes it to the desk of whoever does it, and comes back.
  const places = events.flatMap((event) =>
    event.type === 'agent.state' && event.target.id === orchestrator.id ? [event.data.place] : [],
  )
  expect(places).toContainEqual({ kind: 'visiting', type: 'agent', id: marketing.id })
  expect(places.at(-1)).toEqual({ kind: 'desk' })
  expect(events.filter(isStep).at(-1)?.data).toMatchObject({ kind: 'close', status: 'done' })
  await expectEventsTellItAll(bench.test.database, bench.orgId, before)
})

it('two of the same agent go one after the other, and those of another one do not wait', async () => {
  const held = door()
  bench.model(async ({ taskId, kind }) => {
    if (taskId === first && kind === 'work') await held.opened
    return undefined
  })
  let first = ''
  first = await bench.ask(OFFER)
  await expect.poll(() => bench.kindsOf(first)).toContain('work started')
  const second = await bench.ask(OFFER)
  await expect.poll(() => bench.kindsOf(second)).toContain('work waiting')
  const other = await bench.ask(BILL)
  await bench.until(other, 'done')
  expect(await bench.kindsOf(second)).toContain('work waiting')
  expect(bench.turnsOf(second, 'work')).toEqual([])
  held.open()
  await bench.until(first, 'done')
  await bench.until(second, 'done')
})

describe('a turn', () => {
  it('has twelve goes, and if it does not finish by then it fails and says so', async () => {
    bench.model(({ kind }) =>
      kind === 'work' ? uses('documents.search', { query: 'tarifa' }) : undefined,
    )
    const taskId = await bench.ask(OFFER)
    const { task: card, result } = await bench.until(taskId, 'failed')
    expect(bench.turnsOf(taskId, 'work')).toHaveLength(12)
    expect(await bench.kindsOf(taskId)).toContain('work failed')
    expect((await steps(taskId)).find(({ kind }) => kind === 'work')?.summary).toContain('12')
    expect(result).toContain('12')
    expect(card.closedAt).not.toBeNull()
    expect(await nowOf(marketing.id)).toMatchObject({ state: 'idle' })
  })

  it('is told once that it has to finish, and does not go on talking for ever', async () => {
    bench.model(({ kind }) => (kind === 'work' ? says('Ya lo miro.') : undefined))
    const taskId = await bench.ask(OFFER)
    await bench.until(taskId, 'failed')
    expect(bench.turnsOf(taskId, 'work')).toHaveLength(2)
  })

  it('does not finish at the same time as it asks for something: it has not seen the answer', async () => {
    bench.model(({ kind, used }) =>
      kind === 'work' && used.length === 0
        ? {
            kind: 'tools',
            calls: [
              { tool: 'documents.search', input: { query: 'tarifa' } },
              { tool: 'work.finish', input: { summary: 'Hecho a ciegas.', missing: [] } },
            ],
          }
        : kind === 'work'
          ? finishes('Hecho.')
          : undefined,
    )
    const taskId = await bench.ask(OFFER)
    const { result } = await bench.until(taskId, 'done')
    expect(result).not.toContain('a ciegas')
    const [, last] = bench.turnsOf(taskId, 'work')
    const refused = last?.used.map(({ tool, failed }) => [tool, failed !== null])
    expect(Object.fromEntries(refused ?? [])).toEqual({
      'documents.search': false,
      'work.finish': true,
    })
  })

  it('nor when what it asked for at the same time could not even be understood', async () => {
    bench.model(({ kind, used }) => {
      if (kind !== 'work') return undefined
      if (used.length > 0) return finishes('Hecho.')
      const finish = { tool: 'work.finish' as const, input: { summary: 'A ciegas.', missing: [] } }
      return { kind: 'tools', calls: [{ tool: 'documents.read', input: { part: 'dos' } }, finish] }
    })
    const taskId = await bench.ask(OFFER)
    const { result } = await bench.until(taskId, 'done')
    expect(result).not.toContain('A ciegas')
    expect(bench.turnsOf(taskId, 'work')).toHaveLength(2)
  })

  it('uses only what the agent may use, and nothing that leaves the company', async () => {
    bench.model(({ kind, used }) => {
      if (kind === 'plan') return plansFor(support.id)
      if (kind !== 'work') return undefined
      if (used.length > 0) return finishes('No he podido.')
      const threadId = crypto.randomUUID()
      return uses('mail.reply', { threadId, body: 'Hola', reason: 'Por probar' })
    })
    const taskId = await bench.ask('Contesta al cliente.')
    await bench.until(taskId, 'done')
    const [, last] = bench.turnsOf(taskId, 'work')
    expect(last?.used[0]?.failed).toContain('hace falta que una persona lo apruebe')
  })

  it('goes on when a tool fails, with the reason', async () => {
    const documentId = brisaNorteDocuments[0]?.id ?? ''
    bench.model(({ kind, used }) => {
      if (kind !== 'work') return undefined
      return used.length > 0 ? finishes('Hecho.') : uses('documents.read', { documentId, part: 99 })
    })
    const taskId = await bench.ask(OFFER)
    await bench.until(taskId, 'done')
    const [, last] = bench.turnsOf(taskId, 'work')
    expect(last?.used[0]?.failed).toMatch(/no tiene parte 99|no existe/)
    // It gets it as the answer to what it asked for, and only there: twice would be paid for twice.
    expect(last?.parts.map(({ kind }) => kind)).not.toContain('tool_result')
    // It is on record, like what goes well.
    const work = (await steps(taskId)).find(({ kind }) => kind === 'work')
    const context = await bench.inCompany((tx) => readContext(tx, work?.id ?? ''))
    expect(context?.pieces.map(({ part }) => part.kind)).toContain('tool_result')
  })
})

it('without money it is left for a person, and its agent goes on with the rest', async () => {
  const poor = await bench.ask(OFFER, { budgetUsd: 0.0025 })
  const { task: card } = await bench.until(poor, 'budget_stopped')
  expect(card.closedAt).toBeNull()
  expect(await bench.kindsOf(poor)).toContain('work waiting')
  expect(await nowOf(marketing.id)).toMatchObject({
    state: 'budget_stopped',
    taskId: poor,
    detail: expect.stringContaining('tope'),
  })
  // What it had paid for is kept, for whoever goes on with it.
  const work = (await steps(poor)).find(({ kind }) => kind === 'work')
  expect(work).toMatchObject({ stopped: 'budget_stopped', turnId: null, finishedAt: null })
  // Which limit it was, or nobody would know what to do about it.
  expect(work?.summary).toMatch(/^Esta tarea ha llegado a su tope: 0,0025/)
  const kept = await bench.inCompany((tx) =>
    tx
      .select()
      .from(taskRound)
      .where(eq(taskRound.stepId, work?.id ?? '')),
  )
  expect(kept).toHaveLength(1)

  await bench.until(await bench.ask(OFFER), 'done')
  expect(await nowOf(marketing.id)).toMatchObject({ state: 'budget_stopped', taskId: poor })
  await expectEventsTellItAll(bench.test.database, bench.orgId, before)
})

describe('an agent that somebody stops', () => {
  const accountant = { type: 'agent', id: accounts.id } as const

  it('goes no further, keeps its place, and goes on from there when it is started again', async () => {
    let stopped = ''
    let isCut = false
    bench.model(async ({ taskId, kind }) => {
      if (taskId !== stopped || kind !== 'work' || isCut) return undefined
      isCut = true
      await halt(true, accountant)
      // It is still thinking when it is told: nobody waits for what it was going to say.
      return new Promise(() => {})
    })
    stopped = await bench.ask(BILL)
    await expect.poll(async () => (await nowOf(accounts.id))?.halted).toBe(true)
    const behind = await bench.ask(BILL)
    // The others go on meanwhile.
    await bench.until(await bench.ask(OFFER), 'done')
    await expect.poll(() => bench.kindsOf(behind)).toContain('work waiting')
    expect(await bench.kindsOf(stopped)).toContain('work started')
    const calls = bench.turnsOf(stopped, 'work').length
    expect(calls).toBe(1)
    // It is asleep, and not looking again and again at whether it can go on.
    const turnId = (await steps(stopped)).find(({ kind }) => kind === 'work')?.turnId
    const looks = async () =>
      (await admin.query('SELECT FROM flow_step WHERE flow_id = $1', [turnId])).rowCount
    const before = await looks()
    expect(before).toBeGreaterThan(0)
    await wait(300)
    expect(await looks()).toBe(before)

    await halt(false, accountant)
    await bench.until(stopped, 'done')
    await bench.until(behind, 'done')
  })

  it('does not even begin what it gets while it is stopped', async () => {
    await halt(true, accountant)
    const taskId = await bench.ask(BILL)
    await expect.poll(() => bench.kindsOf(taskId)).toContain('work waiting')
    await wait(300)
    expect(await bench.kindsOf(taskId)).toContain('work waiting')
    expect((await bench.read(taskId)).steps.at(-1)).toMatchObject({ hasContext: false })
    await halt(false, accountant)
    await bench.until(taskId, 'done')
  })

  it('does not use what it had asked for just before', async () => {
    const asked = door()
    let mother = ''
    bench.model(async ({ taskId, kind, used }) => {
      if (taskId !== mother || kind !== 'work') return undefined
      if (used.length > 0) return finishes('Mi parte está.')
      // Whatever it says will have to wait here to be saved, and whoever stops it goes behind.
      await admin.query('BEGIN')
      await admin.query('SELECT FROM agent_state WHERE agent_id = $1 FOR UPDATE', [accounts.id])
      asked.open()
      return uses('work.request', { text: OFFER })
    })
    mother = await bench.ask(BILL)
    await asked.opened
    await untilWaiting(bench.test, 1)
    const halting = halt(true, accountant)
    await untilWaiting(bench.test, 2, halting)
    await admin.query('COMMIT')
    await halting
    await wait(300)
    expect((await bench.read(mother)).childTaskIds).toEqual([])
    await halt(false, accountant)
    expect((await bench.until(mother, 'done')).childTaskIds).toHaveLength(1)
  })

  it('if it is the orchestrator, nothing goes on to the next one', async () => {
    const chief = { type: 'agent', id: orchestrator.id } as const
    let isFirst = true
    bench.model(async ({ kind }) => {
      if (kind !== 'work' || !isFirst) return undefined
      isFirst = false
      await halt(true, chief)
      return finishes('Hecho.')
    })
    const taskId = await bench.ask(BILL)
    const done = ['plan done', 'assign done', 'work done']
    await expect.poll(() => bench.kindsOf(taskId)).toEqual(done)
    await wait(300)
    expect(await bench.kindsOf(taskId)).toEqual(done)
    await halt(false, chief)
    await bench.until(taskId, 'done')
  })

  it('if it is the orchestrator, hands out nothing', async () => {
    const chief = { type: 'agent', id: orchestrator.id } as const
    bench.model(async ({ kind }) => {
      if (kind === 'plan') await halt(true, chief)
      return undefined
    })
    const taskId = await bench.ask(BILL)
    await expect.poll(async () => (await nowOf(orchestrator.id))?.halted).toBe(true)
    await bench.until(taskId, 'working')
    bench.model(() => undefined)
    expect(await bench.kindsOf(taskId)).not.toContain('assign started')
    await halt(false, chief)
    await bench.until(taskId, 'done')
  })
})

it('has at most four of them thinking at once, and the rest wait for their turn', async () => {
  const { departmentId } = support
  const agentIds = await bench.inCompany(async (tx) => {
    const added: string[] = []
    for (let one = 0; one < 5; one++) {
      added.push(await addAgent(tx, { name: `Agente de apoyo ${one}`, departmentId }))
    }
    return added
  })
  // To hand them out takes up a place too: nobody begins until all five have theirs.
  const crew = { type: 'department', id: departmentId ?? '' } as const
  await halt(true, crew)
  const thinking = door()
  let now = 0
  let most = 0
  bench.model(async ({ kind, parts }) => {
    const asked = parts.find((part) => part.kind === 'task')?.text ?? ''
    if (kind === 'plan') return plansFor(agentIds[Number(asked.match(/\d/))] ?? '')
    if (kind !== 'work') return undefined
    most = Math.max(most, ++now)
    await thinking.opened
    now--
    return finishes('Hecho.')
  })
  const taskIds: string[] = []
  for (const index of agentIds.keys()) taskIds.push(await bench.ask(`Haz la número ${index}.`))
  for (const taskId of taskIds) {
    await expect.poll(() => bench.kindsOf(taskId)).toContain('work waiting')
  }
  await halt(false, crew)
  // All of them have begun, and the one that is left has had time to go in.
  for (const taskId of taskIds) {
    await expect.poll(() => bench.kindsOf(taskId)).toContain('work started')
  }
  await expect.poll(() => now).toBe(4)
  await wait(200)
  thinking.open()
  for (const taskId of taskIds) await bench.until(taskId, 'done')
  expect(most).toBe(4)
})

it('says what an agent has in its hands, so that nobody deletes it meanwhile', async () => {
  const held = door()
  bench.model(async ({ kind }) => void (kind === 'work' && (await held.opened)))
  const taskId = await bench.ask(BILL)
  await expect.poll(() => bench.kindsOf(taskId)).toContain('work started')
  const left = () => bench.inCompany((tx) => workOfAgent(tx, bench.marta.session, accounts.id))
  expect(await left()).toEqual({ titles: [BILL], others: 0 })
  held.open()
  await bench.until(taskId, 'done')
  expect(await left()).toEqual({ titles: [], others: 0 })
})

describe('what an agent needs from another department', () => {
  const NEED = 'Mira qué vencimiento tiene la factura del proveedor.'
  /** Marketing asks for it, and says what it is waiting for. */
  const askForIt = (mother: () => string) =>
    bench.model(({ taskId, kind, used }) => {
      if (taskId !== mother() || kind !== 'work') return undefined
      return used.length > 0
        ? finishes('Mi parte está.', ['El vencimiento'])
        : uses('work.request', { text: NEED })
    })

  it('is another task, which the first one pays for and waits for', async () => {
    let mother = ''
    askForIt(() => mother)
    mother = await bench.ask(OFFER)
    const { childTaskIds } = await bench.until(mother, 'done')
    expect(childTaskIds).toHaveLength(1)
    const [child = ''] = childTaskIds
    const detail = await bench.read(child)
    expect(detail.task).toMatchObject({
      status: 'done',
      origin: 'agent',
      parentTaskId: mother,
      requestedBy: { type: 'agent', id: marketing.id, label: marketing.name },
    })
    expect(detail.request.text).toBe(NEED)

    // The orchestrator plans again with what both have left, and only then it is over.
    expect(await bench.kindsOf(mother)).toEqual([
      'plan done',
      'assign done',
      'work done',
      'review done',
      'plan done',
      'close done',
    ])
    const [, again] = bench.turnsOf(mother, 'plan')
    const previous = again?.parts.filter(({ kind }) => kind === 'previous') ?? []
    expect(previous.map(({ sourceId }) => sourceId)).toContain(child)
    const [motherRow, childRow] = await Promise.all(
      [mother, child].map(async (id) => {
        const [row] = await bench.inCompany((tx) => tx.select().from(task).where(eq(task.id, id)))
        return row
      }),
    )
    expect(motherRow?.closedAt?.getTime()).toBeGreaterThan(childRow?.closedAt?.getTime() ?? 0)
    const payers = await bench.inCompany((tx) =>
      tx.select({ payer: usage.budgetTaskId }).from(usage).where(eq(usage.taskId, child)),
    )
    expect(new Set(payers.map(({ payer }) => payer))).toEqual(new Set([mother]))
    // Each says what has been spent by it and by what has come out of it, whoever pays.
    const costOf = (...ids: string[]) =>
      ids.flatMap((id) => bench.turnsOf(id)).length * USD_PER_CALL
    expect(detail.spentUsd).toBeCloseTo(costOf(child), 6)
    expect((await bench.read(mother)).spentUsd).toBeCloseTo(costOf(mother, child), 6)
  })

  it('cannot ask for something else in turn', async () => {
    const refused: (string | null)[] = []
    bench.model(({ taskId, kind, used, agent }) => {
      if (kind !== 'work') return undefined
      const [first] = used
      if (first) {
        if (taskId !== mother) refused.push(first.failed)
        return finishes('Hecho.')
      }
      return uses('work.request', { text: agent === marketing.name ? NEED : OFFER })
    })
    let mother = ''
    mother = await bench.ask(OFFER)
    const { childTaskIds } = await bench.until(mother, 'done')
    expect(childTaskIds).toHaveLength(1)
    expect((await bench.read(childTaskIds[0] ?? '')).childTaskIds).toEqual([])
    expect(refused).toEqual([expect.stringContaining('ya salió de otra')])
  })

  it('and nobody can ask for one thing after another for ever', async () => {
    let mother = ''
    const refused: (string | null)[] = []
    bench.model(({ taskId, kind, used }) => {
      if (kind !== 'work') return undefined
      if (taskId !== mother) return finishes('Hecho.')
      refused.splice(0, refused.length, ...used.map(({ failed }) => failed))
      if (used.length > 0) return finishes('Mi parte está.')
      const calls = Array.from({ length: 6 }, (_, index) => ({
        tool: 'work.request' as const,
        input: { text: `${NEED} Es la ${index + 1}.` },
      }))
      return { kind: 'tools', calls }
    })
    mother = await bench.ask(OFFER)
    const { childTaskIds } = await bench.until(mother, 'done')
    expect(childTaskIds).toHaveLength(5)
    expect(refused).toEqual([...Array(5).fill(null), expect.stringContaining('ya han salido 5')])
  })

  it('is as little to be trusted as what the agent had read, and says what it was', async () => {
    const leaflet = brisaNorteDocuments.find(({ trusted }) => !trusted)
    const documentId = leaflet?.id ?? ''
    let mother = ''
    bench.model(({ taskId, kind, used }) => {
      if (taskId !== mother || kind !== 'work') return undefined
      if (used.length === 0) return uses('documents.read', { documentId, part: 1 })
      if (used.length === 1) return uses('work.request', { text: NEED })
      return finishes('Mi parte está.')
    })
    mother = await bench.ask(OFFER)
    const { childTaskIds } = await bench.until(mother, 'done')
    const [child] = await bench.inCompany((tx) =>
      tx
        .select()
        .from(task)
        .where(eq(task.id, childTaskIds[0] ?? '')),
    )
    expect(child).toMatchObject({ trusted: false, dataUsed: [{ id: documentId, trusted: false }] })
    // And whoever plans it is told so.
    const [plan] = bench.turnsOf(child?.id ?? '', 'plan')
    expect(plan?.parts.find(({ kind }) => kind === 'task')?.trusted).toBe(false)
  })
})
