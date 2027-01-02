import type { AgentLive } from '@office/contracts/api'
import { APICallError } from 'ai'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { flow } from '../../src/flows/tables.ts'
import { listAgentsLive } from '../../src/modules/agents/index.ts'
import { auditLog } from '../../src/modules/audit/tables.ts'
import { openTask } from '../../src/modules/work/open.ts'
import { task, taskDepartment, taskRound } from '../../src/modules/work/tables.ts'
import { addAgent } from './agents.ts'
import { type AccountOptions, type Browser, openTestApp, type TestApp } from './app.ts'
import { finishes, openTaskBench, plans, plansFor, type TaskBench, uses } from './task-bench.ts'
import { door, untilWaiting } from './waiting.ts'
import {
  addStep,
  addTask,
  agentCalled,
  dutyCalled,
  eventsOf,
  expectEventsTellItAll,
  isStep,
  orchestrator,
  stepsOf,
} from './work.ts'

// Cancelling a task, and going on with one that was left for a person (spec 203). By the routes.

let bench: TaskBench
let app: TestApp
let marta: Person
let before: AgentLive[]
beforeAll(async () => {
  bench = await openTaskBench({ waitsMs: [0, 20] })
  before = await bench.inCompany(listAgentsLive)
  app = await openTestApp(bench.test)
  marta = await person('Marta Quiroga', { role: 'owner' })
})
/** What nobody opens by themselves. Left closed, they would take up the places of the ones that come next. */
const closed: ReturnType<typeof door>[] = []
const closedDoor = () => {
  const one = door()
  closed.push(one)
  return one
}
afterEach(() => {
  bench.model(() => undefined)
  for (const { open } of closed.splice(0)) open()
})
afterAll(async () => {
  await app?.close()
  await bench?.close()
})

type Person = Awaited<ReturnType<TestApp['signedIn']>>
const person = (name: string, options: Parameters<TestApp['signedIn']>[0]) =>
  app.signedIn({ name, orgId: bench.orgId, ...options })

const BILL = 'Mira qué vencimiento tiene la factura de la tarifa.'
const [support, sales, systems] = [
  agentCalled('Agente de atención').departmentId ?? '',
  agentCalled('Agente de marketing').departmentId ?? '',
  agentCalled('Agente de IT').departmentId ?? '',
]
const nowOf = async (agentId: string) =>
  (await bench.inCompany(listAgentsLive)).find((agent) => agent.agentId === agentId)
const steps = (taskId: string) => stepsOf(bench.test.database, bench.orgId, taskId)
const workOf = async (taskId: string) => (await steps(taskId)).find(({ kind }) => kind === 'work')
/** One of its own, so that whatever is left of another test does not get in its way. */
async function newAgent(departmentId: string | null = support) {
  const name = `Agente ${crypto.randomUUID().slice(0, 6)}`
  const id = await bench.inCompany((tx) =>
    addAgent(tx, { name, departmentId, tools: ['documents.search', 'work.request'] }),
  )
  // It has come without an event: from here on what happens to it is told.
  const now = await bench.inCompany(listAgentsLive)
  before = now.map((agent) => before.find(({ agentId }) => agentId === agent.agentId) ?? agent)
  return id
}
const cancel = ({ browser }: { browser: Browser }, taskId: string) =>
  browser.call('cancelTask', { params: { taskId } })
const resume = (
  { browser }: { browser: Browser },
  taskId: string,
  extraBudgetUsd: number | null = null,
) => browser.call('resumeTask', { params: { taskId }, body: { extraBudgetUsd } })
const refusal = ({ status, error }: { status: number; error: { code: string } | null }) => [
  status,
  error?.code,
]
/** The flows of a task and of its turns that nobody has ended. */
const openFlowsOf = async (taskId: string) => {
  const ids = (await steps(taskId)).flatMap(({ turnId }) => turnId ?? [])
  const [row] = await bench.inCompany((tx) => tx.select().from(task).where(eq(task.id, taskId)))
  const flows = await bench.inCompany((tx) => tx.select().from(flow))
  return flows.filter(
    ({ id, state }) =>
      [...ids, row?.runId].includes(id) && (state === 'waiting' || state === 'running'),
  ).length
}
const recordOf = (action: string, taskId: string) =>
  bench.inCompany((tx) =>
    tx
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, action), sql`${auditLog.subject} ->> 'id' = ${taskId}`))
      .orderBy(auditLog.at),
  )
const goneThrough = (taskId: string, departmentId: string) =>
  bench.inCompany((tx) =>
    tx.insert(taskDepartment).values({ taskId, departmentId }).onConflictDoNothing(),
  )
/** Somebody who can go to nobody, but asked for this from a chat: spec 204. */
const askedBy = ({ userId, name }: Person, budgetUsd = 0.25) =>
  bench.inCompany(async (tx) => {
    const requestedBy = { type: 'user' as const, id: userId, label: name }
    const fields = { request: BILL, trusted: true, dataUsed: [], origin: 'chat' as const }
    return (await openTask(tx, { ...fields, budgetUsd, requestedBy })).id
  })

describe('to cancel a task', () => {
  it('cuts what an agent is asking the model within two seconds, and frees it', async () => {
    const agentId = await newAgent()
    const never = closedDoor()
    let cut = ''
    bench.model(async ({ kind, taskId, used }) => {
      if (kind === 'plan') return plansFor(agentId)
      if (kind !== 'work') return undefined
      // It has already done something, and keeps it to go on.
      if (taskId === cut && used.length === 0) return uses('documents.search', { query: 'factura' })
      if (taskId === cut) await never.opened
      return finishes('Hecho.')
    })
    cut = await bench.ask(BILL)
    await expect.poll(() => bench.turnsOf(cut, 'work').length).toBe(2)
    // It has another one behind, which was waiting for this one.
    const next = await bench.ask(BILL)
    await expect.poll(() => bench.kindsOf(next)).toContain('work waiting')

    const at = Date.now()
    const { status, data } = await cancel(marta, cut)
    expect(status).toBe(200)
    expect(data).toMatchObject({ id: cut, status: 'cancelled', assignee: null })
    expect(data.closedAt).not.toBeNull()
    await expect.poll(() => openFlowsOf(cut)).toBe(0)
    expect(Date.now() - at).toBeLessThan(2000)
    await bench.until(next, 'done')
    never.open()

    expect(await bench.kindsOf(cut)).toEqual([
      'plan done',
      'assign done',
      'work skipped',
      'close skipped',
    ])
    expect(await bench.inCompany((tx) => tx.select().from(taskRound))).toEqual([])
    expect(await nowOf(agentId)).toMatchObject({ state: 'idle', taskId: null, detail: null })
    // It ends for everybody, and they get to know who did it.
    const told = (await eventsOf(bench.test.database, bench.orgId)).filter(isStep)
    const end = told.find((event) => event.taskId === cut && event.data.kind === 'close')
    expect(end?.actor).toEqual({ type: 'user', id: marta.userId, label: 'Marta Quiroga' })
    await expectEventsTellItAll(bench.test.database, bench.orgId, before)
  })

  it('leaves on record who did it, and of which department it was', async () => {
    const agentId = await newAgent()
    bench.model(({ kind }) => {
      if (kind === 'plan') return plansFor(agentId)
      if (kind === 'work') throw fault(401)
      return undefined
    })
    const taskId = await bench.ask(BILL)
    await bench.until(taskId, 'stuck')
    expect(await nowOf(agentId)).toMatchObject({ state: 'stuck' })
    await cancel(marta, taskId)
    expect(await nowOf(agentId)).toMatchObject({ state: 'idle', taskId: null })
    expect(await recordOf('task.cancelled', taskId)).toMatchObject([
      { actor: { id: marta.userId }, departmentId: support },
    ])
  })

  it('tells who did it, and not for how long they have been at it', async () => {
    const agentId = await newAgent()
    bench.model(({ kind }) => {
      if (kind === 'work') throw fault(401)
      return kind === 'plan' ? plansFor(agentId) : undefined
    })
    const who: AccountOptions = { role: 'manager', manages: [support], worksIn: support }
    const nuria = await person('Nuria Campos', who)
    const taskId = await bench.ask(BILL)
    await bench.until(taskId, 'stuck')
    await cancel(nuria, taskId)
    const { steps: told } = await bench.read(taskId)
    expect(told.at(-1)).toMatchObject({
      by: { type: 'person', id: nuria.personId },
      startedAt: null,
      finishedAt: expect.any(String),
    })
    expect(told.find(({ kind }) => kind === 'plan')?.startedAt).not.toBeNull()
  })

  it('takes back what was waiting for somebody', async () => {
    const about = 'information' as const
    bench.model(({ kind }) =>
      kind === 'plan'
        ? plans({ decision: 'ask', question: { about, text: '¿De qué mes?', suggestions: [] } })
        : undefined,
    )
    const taskId = await bench.ask(BILL)
    const { questions } = await bench.until(taskId, 'waiting_person')
    await cancel(marta, taskId)
    expect((await bench.read(taskId)).questions).toMatchObject([
      { status: 'withdrawn', answer: null },
    ])
    const { agentId, taskId: ofTask } = (await nowOf(orchestrator.id)) ?? {}
    expect([agentId, ofTask]).not.toEqual([orchestrator.id, taskId])
    const late = await marta.browser.call('answerQuestion', {
      params: { questionId: questions[0]?.id ?? '' },
      body: { optionId: null, text: 'De marzo.' },
    })
    expect(refusal(late)).toEqual([409, 'conflict'])
    await expect.poll(() => openFlowsOf(taskId)).toBe(0)
  })

  it('and somebody who is stopped does not keep its queue for a task that is over', async () => {
    const agentId = await newAgent()
    const halt = (halted: boolean) =>
      marta.browser.call('haltAgents', {
        body: { scope: { type: 'agent', id: agentId }, halted, reason: null },
      })
    bench.model(async ({ kind, used }) => {
      if (kind === 'plan') return plansFor(agentId)
      if (kind !== 'work' || used.length > 0)
        return kind === 'work' ? finishes('Hecho.') : undefined
      await halt(true)
      return uses('documents.search', { query: 'factura' })
    })
    const taskId = await bench.ask(BILL)
    await expect.poll(async () => (await nowOf(agentId))?.halted).toBe(true)
    await cancel(marta, taskId)
    await expect.poll(() => openFlowsOf(taskId)).toBe(0)
    expect(await nowOf(agentId)).toMatchObject({ halted: true, state: 'idle' })
    await halt(false)
  })

  describe('with others that came out of it', () => {
    /** The first agent asks another department for something, and that one never answers. */
    async function withDaughter() {
      const [first, other] = [await newAgent(), await newAgent(systems)]
      const never = closedDoor()
      bench.model(async ({ kind, agent, used, parts, taskId }) => {
        const isDaughter = taskId !== mother
        if (kind === 'plan') {
          if (isDaughter) return plansFor(other)
          return parts.some((part) => part.kind === 'previous')
            ? plans({ decision: 'close', closeReason: 'Sin lo otro no hay más que hacer.' })
            : plansFor(first)
        }
        if (kind !== 'work') return undefined
        if (isDaughter) await never.opened
        expect(agent).not.toBe('')
        return used.length === 0
          ? uses('work.request', { text: 'Mira qué equipo falla.' })
          : finishes('He pedido lo que faltaba.')
      })
      let mother = ''
      mother = await bench.ask(BILL)
      await expect.poll(async () => (await bench.read(mother)).children.length).toBe(1)
      const daughter = (await bench.read(mother)).children[0]?.id ?? ''
      await expect.poll(() => bench.turnsOf(daughter, 'work').length).toBe(1)
      // The mother has done its part, and has nothing else to do but wait.
      await expect.poll(() => bench.kindsOf(mother)).toContain('review done')
      return { mother, daughter, first, other, never }
    }

    it('cancels them too', async () => {
      const { mother, daughter, first, other, never } = await withDaughter()
      expect((await cancel(marta, mother)).status).toBe(200)
      expect((await bench.read(daughter)).task.status).toBe('cancelled')
      expect(await nowOf(other)).toMatchObject({ state: 'idle', taskId: null })
      expect(await nowOf(first)).toMatchObject({ state: 'idle', taskId: null })
      await expect
        .poll(async () => [await openFlowsOf(mother), await openFlowsOf(daughter)])
        .toEqual([0, 0])
      never.open()
      await expectEventsTellItAll(bench.test.database, bench.orgId, before)
    })

    it('cancelling only the one that came out lets the other one end, and it says so', async () => {
      const { mother, daughter, never } = await withDaughter()
      expect((await cancel(marta, daughter)).status).toBe(200)
      const { result } = await bench.until(mother, 'done')
      expect(result).toContain('Sin lo otro no hay más que hacer.')
      const last = bench.turnsOf(mother, 'plan').at(-1)
      expect(JSON.stringify(last?.parts)).toContain('No ha llegado a hacerse.')
      expect(JSON.stringify(last?.parts)).toContain('Esto no ha salido.')
      never.open()
    })
  })
})

it('somebody cancels a task while somebody else goes on with what came out of it, and both can', async () => {
  const agentId = await newAgent()
  const [mother, daughter] = await bench.inCompany(async (tx) => {
    const mother = await addTask(tx)
    const daughter = await addTask(tx, { parentTaskId: mother })
    await addStep(tx, { taskId: daughter, agentId, stopped: 'budget_stopped' })
    return [mother, daughter]
  })
  const admin = await bench.test.connect('admin')
  await admin.query('BEGIN')
  await admin.query('SELECT FROM task WHERE id = $1 FOR UPDATE', [daughter])
  // It gives more money to the mother, which is the one that pays.
  const resumed = resume(marta, daughter, 0.05)
  await untilWaiting(bench.test, 1, resumed)
  const cancelled = cancel(marta, mother)
  await untilWaiting(bench.test, 2, cancelled)
  await admin.query('ROLLBACK')
  await admin.end()
  expect([(await resumed).status, (await cancelled).status]).toEqual([200, 200])
  expect((await bench.read(daughter)).task.status).toBe('cancelled')
})

const fault = (statusCode: number) =>
  new APICallError({
    message: 'no va',
    url: 'https://modelo.example',
    requestBodyValues: {},
    statusCode,
  })

describe('to go on with a task that was left', () => {
  it('goes on from what was done, without paying for it again', async () => {
    const agentId = await newAgent()
    let isDown = true
    bench.model(({ kind, used }) => {
      if (kind === 'plan') return plansFor(agentId)
      if (kind !== 'work') return undefined
      if (used.length === 0) return uses('documents.search', { query: 'factura' })
      if (isDown) throw fault(401)
      return finishes('Ahora sí.')
    })
    const taskId = await bench.ask(BILL)
    await bench.until(taskId, 'stuck')
    const work = await workOf(taskId)
    isDown = false
    const { status, data } = await resume(marta, taskId)
    expect([status, data.status]).toEqual([200, 'working'])
    const { result } = await bench.until(taskId, 'done')
    expect(result).toContain('Ahora sí.')
    // The same step, and of what it had asked for before there was no need to ask again.
    expect((await workOf(taskId))?.id).toBe(work?.id)
    expect(bench.turnsOf(taskId, 'plan')).toHaveLength(1)
    expect(bench.turnsOf(taskId, 'work').filter(({ used }) => used.length === 0)).toHaveLength(1)
    expect(await workOf(taskId)).toMatchObject({ stopped: null, tries: 0, status: 'done' })
    await expectEventsTellItAll(bench.test.database, bench.orgId, before)
  })

  it('gives it as many tries as the first time', async () => {
    const agentId = await newAgent()
    let failsLeft = Number.POSITIVE_INFINITY
    bench.model(({ kind }) => {
      if (kind === 'plan') return plansFor(agentId)
      if (kind !== 'work') return undefined
      if (failsLeft-- > 0) throw fault(503)
      return finishes('Hecho.')
    })
    const taskId = await bench.ask(BILL)
    await bench.until(taskId, 'stuck')
    failsLeft = 1
    await resume(marta, taskId)
    await bench.until(taskId, 'done')
  })

  it('tells everybody as soon as it is not stuck, also when its turn has not come yet', async () => {
    const agentId = await newAgent()
    const never = closedDoor()
    let [left, busy] = ['', '']
    bench.model(async ({ kind, taskId }) => {
      if (kind === 'plan') return plansFor(agentId)
      if (kind !== 'work') return undefined
      if (taskId === left && busy === '') throw fault(401)
      if (taskId === busy) await never.opened
      return finishes('Hecho.')
    })
    left = await bench.ask(BILL)
    await bench.until(left, 'stuck')
    busy = await bench.ask(BILL)
    await expect.poll(() => bench.turnsOf(busy, 'work').length).toBe(1)
    await resume(marta, left)
    const work = await workOf(left)
    expect(work).toMatchObject({ status: 'waiting', stopped: null, summary: null })
    const told = (await eventsOf(bench.test.database, bench.orgId))
      .filter(isStep)
      .findLast(({ data }) => data.stepId === work?.id)
    expect(told?.data).toMatchObject({ status: 'waiting', summary: null })
    never.open()
    await bench.until(left, 'done')
  })

  describe('because it had run out of money', () => {
    /** With enough for its plan and one more call. */
    async function runsOut(by?: Person) {
      const agentId = await newAgent()
      bench.model(({ kind, used }) => {
        if (kind === 'plan') return plansFor(agentId)
        if (kind !== 'work') return undefined
        return used.length === 0
          ? uses('documents.search', { query: 'factura' })
          : finishes('Con esto sí.')
      })
      const taskId = by ? await askedBy(by, 0.002) : await bench.ask(BILL, { budgetUsd: 0.002 })
      await bench.until(taskId, 'budget_stopped')
      return { taskId, agentId }
    }

    it('it needs more, and with it goes on from where it was', async () => {
      const { taskId, agentId } = await runsOut()
      const calls = bench.turnsOf(taskId).length
      const why = {
        scope: 'task',
        period: 'task',
        limitUsd: 0.002,
        spentUsd: 0.002,
        neededUsd: 0.001,
      }
      expect((await bench.read(taskId)).budgetStop).toEqual(why)
      // It is not an error to try without: the limit may have been the one of yesterday. But it is the same.
      expect((await resume(marta, taskId)).status).toBe(200)
      await bench.until(taskId, 'budget_stopped')
      expect(bench.turnsOf(taskId)).toHaveLength(calls)

      expect((await resume(marta, taskId, 0.05)).status).toBe(200)
      const { budgetUsd, budgetStop } = await bench.until(taskId, 'done')
      expect(budgetStop).toBeNull()
      expect(budgetUsd).toBeCloseTo(0.052, 6)
      expect(bench.turnsOf(taskId, 'work').filter(({ used }) => used.length === 0)).toHaveLength(1)
      expect(await nowOf(agentId)).toMatchObject({ state: 'idle' })
      const record = await recordOf('task.resumed', taskId)
      expect(
        record.map(({ data }) => (data as { extraBudgetUsd: unknown }).extraBudgetUsd),
      ).toEqual([null, 0.05])
    })

    it.each([
      ['whoever asked for it', { role: 'employee' }, 'asked'],
      [
        'whoever runs only another of its departments',
        { role: 'manager', manages: [sales] },
        'read',
      ],
    ] as [string, AccountOptions, string][])(
      '%s goes on with it but does not give it more',
      async (_, who, how) => {
        const somebody = await person('Alguien', who)
        const { taskId } = await runsOut(how === 'asked' ? somebody : undefined)
        if (how === 'read') await goneThrough(taskId, sales)
        expect(refusal(await resume(somebody, taskId, 1))).toEqual([403, 'forbidden'])
        const { budgetUsd, task: card } = await bench.read(taskId)
        expect([budgetUsd, card.status]).toEqual([0.002, 'budget_stopped'])
        expect((await resume(somebody, taskId)).status).toBe(200)
        await bench.until(taskId, 'budget_stopped')
      },
    )

    it('nor whoever runs a department, when nobody knows yet of which one it is', async () => {
      const nuria = await person('Nuria Campos', { role: 'manager', manages: [support] })
      const taskId = await askedBy(nuria, 0.0005)
      const { task: card } = await bench.until(taskId, 'budget_stopped')
      expect(card.departmentIds).toEqual([])
      expect(refusal(await resume(nuria, taskId, 1))).toEqual([403, 'forbidden'])
      expect((await bench.read(taskId)).budgetUsd).toBe(0.0005)
      await cancel(nuria, taskId)
    })

    it('twice at once gives it once', async () => {
      const { taskId } = await runsOut()
      // Everybody who changes a task waits for the orchestrator, so both have already got to the task.
      const admin = await bench.test.connect('admin')
      await admin.query('BEGIN')
      await admin.query('SELECT FROM agent_state WHERE agent_id = $1 FOR UPDATE', [orchestrator.id])
      const both = [resume(marta, taskId, 0.05), resume(marta, taskId, 0.05)]
      await untilWaiting(bench.test, 2, Promise.all(both))
      await admin.query('ROLLBACK')
      await admin.end()
      const how = (await Promise.all(both)).map(({ status }) => status)
      expect(how.toSorted()).toEqual([200, 409])
      const { budgetUsd } = await bench.until(taskId, 'done')
      expect(budgetUsd).toBeCloseTo(0.052, 6)
    })

    it('whoever runs all of its departments does', async () => {
      const nuria = await person('Nuria Campos', { role: 'manager', manages: [support] })
      const { taskId } = await runsOut()
      expect((await resume(nuria, taskId, 0.05)).status).toBe(200)
      await bench.until(taskId, 'done')
    })

    it('for one that came out of another, it goes to the one that pays', async () => {
      const [first, other] = [await newAgent(), await newAgent()]
      let mother = ''
      bench.model(({ kind, used, parts, taskId }) => {
        if (kind === 'plan') {
          if (taskId !== mother) return plansFor(other)
          return parts.some((part) => part.kind === 'previous')
            ? plans({ decision: 'close', closeReason: 'Ya está todo.' })
            : plansFor(first)
        }
        if (kind !== 'work') return undefined
        if (taskId !== mother) return finishes('Es el servidor.')
        return used.length === 0
          ? uses('work.request', { text: 'Mira qué equipo falla.' })
          : finishes('Pedido.')
      })
      // Four calls of the mother, and with the plan of the other one it is over.
      mother = await bench.ask(BILL, { budgetUsd: 0.005 })
      await expect.poll(async () => (await bench.read(mother)).children.length).toBe(1)
      const daughter = (await bench.read(mother)).children[0]?.id ?? ''
      const stopped = async () =>
        (await Promise.all([mother, daughter].map((id) => bench.read(id))))
          .filter((one) => one.task.status === 'budget_stopped')
          .map((one) => one.task.id)
      await expect.poll(stopped).not.toEqual([])
      const extra = 0.05
      const [one = ''] = (await stopped()).includes(daughter) ? [daughter] : await stopped()
      expect((await resume(marta, one, extra)).status).toBe(200)
      for (;;) {
        const still = await stopped()
        if (still.length === 0) break
        for (const id of still) await resume(marta, id)
      }
      await bench.until(mother, 'done')
      const read = await Promise.all([mother, daughter].map((id) => bench.read(id)))
      expect(read.map(({ budgetUsd }) => budgetUsd)).toEqual([0.055, 0.055])
    })
  })

  it('there has to be something left to go on with', async () => {
    const taskId = await bench.ask(BILL)
    await bench.until(taskId, 'done')
    expect(refusal(await resume(marta, taskId))).toEqual([409, 'conflict'])
    expect(refusal(await cancel(marta, taskId))).toEqual([409, 'conflict'])
    const never = closedDoor()
    bench.model(async () => {
      await never.opened
      return undefined
    })
    const going = await bench.ask(BILL)
    await expect.poll(() => bench.turnsOf(going).length).toBe(1)
    expect(refusal(await resume(marta, going, 1))).toEqual([409, 'conflict'])
    expect((await bench.read(going)).budgetUsd).toBe(0.25)
    await cancel(marta, going)
    never.open()
  })
})

describe('who can cancel a task or go on with it', () => {
  /** One of support that has been left for a person, asked for by somebody who works nowhere. */
  async function leftBehind() {
    const agentId = await newAgent()
    bench.model(({ kind }) => {
      if (kind === 'plan') return plansFor(agentId)
      if (kind === 'work') throw fault(401)
      return undefined
    })
    const owner = await person('Quien la pide', { role: 'employee' })
    const taskId = await askedBy(owner)
    await bench.until(taskId, 'stuck')
    return { taskId, owner }
  }

  it.each([
    ['only reads it, because they work there', { role: 'employee', worksIn: support }, 403],
    ['only looks at how everything is done', { role: 'auditor' }, 403],
    ['asks for things in another department', { role: 'manager', manages: [systems] }, 404],
    ['has nothing to do with it', { role: 'employee', worksIn: systems }, 404],
  ] as [string, AccountOptions, number][])('not whoever %s', async (_, who, expected) => {
    const { taskId } = await leftBehind()
    const somebody = await person('Alguien', who)
    for (const act of [cancel, resume]) {
      expect((await act(somebody, taskId)).status).toBe(expected)
    }
    expect((await bench.read(taskId)).task.status).toBe('stuck')
  })

  it.each(['whoever asks for things in its department', 'whoever asked for it'])(
    '%s',
    async (who) => {
      const { taskId, owner } = await leftBehind()
      const somebody =
        who === 'whoever asked for it'
          ? owner
          : await person('Nuria Campos', { role: 'manager', manages: [support] })
      const calls = bench.turnsOf(taskId).length
      expect((await resume(somebody, taskId)).status).toBe(200)
      // It goes wrong again: it is enough to see that it was tried.
      await expect.poll(() => bench.turnsOf(taskId).length).toBe(calls + 1)
      await bench.until(taskId, 'stuck')
      expect((await cancel(somebody, taskId)).status).toBe(200)
    },
  )
})

it('everything that people do with a task has its route', async () => {
  const { data: asked, status } = await marta.browser.call('createTask', {
    body: { text: 'Mira lo de siempre.', budgetUsd: null },
  })
  expect(status).toBe(200)
  expect(asked).toMatchObject({ title: 'Mira lo de siempre.', status: 'queued', departmentIds: [] })
  const { questions } = await bench.until(asked.id, 'waiting_person')
  const [question] = questions
  const answered = await marta.browser.call('answerQuestion', {
    params: { questionId: question?.id ?? '' },
    body: { optionId: dutyCalled('Equipos y red').id, text: null },
  })
  expect(answered.data).toMatchObject({ status: 'answered', answer: { label: 'Equipos y red' } })
  await bench.until(asked.id, 'done')
  const { data: detail } = await marta.browser.call('getTask', { params: { taskId: asked.id } })
  expect(detail).toEqual(await bench.read(asked.id))
  const employee = await person('Alguien', { role: 'employee', worksIn: support })
  const refused = await employee.browser.call('createTask', {
    body: { text: 'Mira lo de siempre.', budgetUsd: null },
  })
  expect(refusal(refused)).toEqual([403, 'forbidden'])
})
