import { setTimeout as wait } from 'node:timers/promises'
import type { AgentLive } from '@office/contracts/api'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { haltAgents } from '../../src/modules/agents/halts.ts'
import { beat, listAgentsLive, readHeartbeats } from '../../src/modules/agents/index.ts'
import { readWaiting } from '../../src/modules/approvals/index.ts'
import {
  answerQuestion,
  openWatcher,
  resumeWork,
  tasksOfActions,
  waitingInTasks,
} from '../../src/modules/work/index.ts'
import { cancelTask, resumeTask } from '../../src/modules/work/manage.ts'
import { taskRound } from '../../src/modules/work/tables.ts'
import { addAgent } from './agents.ts'
import { freePort, startProcess, stopProcesses } from './processes.ts'
import { finishes, openTaskBench, plans, plansFor, type TaskBench, uses } from './task-bench.ts'
import { door } from './waiting.ts'
import {
  addStep,
  addTask,
  agentCalled,
  eventsOf,
  expectEventsTellItAll,
  isStep,
  orchestrator,
  stepsOf,
} from './work.ts'

// Whoever looks after what everybody is doing (spec 203). Slow is not stuck: the first one is still at it, and
// for the second one somebody has to do something. Nobody here waits for real: the clock is a false one.

let bench: TaskBench
let admin: Awaited<ReturnType<TaskBench['test']['connect']>>
let before: AgentLive[]
/** The one of these tests. What it has seen in one does not count for the next. */
let watcher: ReturnType<TaskBench['watcher']>
beforeAll(async () => {
  bench = await openTaskBench({ waitsMs: [0, 20] })
  admin = await bench.test.connect('admin')
  before = await bench.inCompany(listAgentsLive)
})
const closed: ReturnType<typeof door>[] = []
beforeEach(() => {
  watcher = bench.watcher()
})
afterEach(async () => {
  bench.model(() => undefined)
  for (const { open } of closed.splice(0)) open()
  vi.restoreAllMocks()
})
afterAll(async () => {
  await admin?.end()
  await bench?.close()
})

const SECOND = 1000
const MINUTE = 60 * SECOND
const BILL = 'Mira qué vencimiento tiene la factura de la tarifa.'
const support = agentCalled('Agente de atención').departmentId

const nowOf = async (agentId: string) =>
  (await bench.inCompany(listAgentsLive)).find((agent) => agent.agentId === agentId)
const taskOf = async (taskId: string) => (await bench.read(taskId)).task
const steps = (taskId: string) => stepsOf(bench.test.database, bench.orgId, taskId)
const workOf = async (taskId: string) => (await steps(taskId)).find(({ kind }) => kind === 'work')
const halt = (halted: boolean, agentId: string) =>
  haltAgents(
    bench.marta,
    { scope: { type: 'agent', id: agentId }, halted, reason: null },
    { resumeWork },
  )
async function newAgent() {
  const name = `Agente ${crypto.randomUUID().slice(0, 6)}`
  const id = await bench.inCompany((tx) =>
    addAgent(tx, { name, departmentId: support, tools: ['documents.search', 'work.request'] }),
  )
  const now = await bench.inCompany(listAgentsLive)
  before = now.map((agent) => before.find(({ agentId }) => agentId === agent.agentId) ?? agent)
  return id
}
const closedDoor = () => {
  const one = door()
  closed.push(one)
  return one
}
/** Its next sign of life has come: from there on, whatever has gone by is known. */
async function hasBeat(agentId: string) {
  const at = bench.now().getTime()
  await expect
    .poll(async () => {
      const beats = await bench.inCompany(readHeartbeats)
      return beats.get(agentId)?.at?.getTime() ?? 0
    })
    .toBeGreaterThanOrEqual(at)
}
/** It is not at anything any more: what it was doing has been cut, and it has gone to sleep. */
async function hasGoneQuiet(agentId: string) {
  const last = async () => (await bench.inCompany(readHeartbeats)).get(agentId)?.at?.getTime()
  await expect
    .poll(async () => {
      const at = await last()
      await wait(200)
      return at === (await last())
    })
    .toBe(true)
}
/** Everything in the company goes on as it is for that long, and somebody is looking all the time. */
async function goBy(ms: number, everyMs = 30 * SECOND) {
  await watcher.look()
  for (let left = ms; left > 0; left -= everyMs) {
    bench.pass(Math.min(left, everyMs))
    await watcher.look()
  }
}
const changesOf = async (agentId: string) =>
  (await eventsOf(bench.test.database, bench.orgId)).flatMap((event) =>
    event.type === 'agent.state' && event.target?.id === agentId ? [event.data] : [],
  )

/** One of its own that has looked for something, has been answered, and is thinking about it. */
async function halfWay() {
  const agentId = await newAgent()
  const thinking = closedDoor()
  bench.model(async ({ kind, used }) => {
    if (kind === 'plan') return plansFor(agentId)
    if (kind !== 'work') return undefined
    if (used.length === 0) return uses('documents.search', { query: 'factura' })
    await thinking.opened
    return finishes('Hecho.')
  })
  const taskId = await bench.ask(BILL)
  const second = () => bench.turnsOf(taskId, 'work').filter(({ used }) => used.length > 0)
  await expect.poll(() => second().length).toBe(1)
  return { agentId, taskId, thinking, second }
}
const firstCalls = (taskId: string) =>
  bench.turnsOf(taskId, 'work').filter(({ used }) => used.length === 0)

describe('an agent that takes longer than it should', () => {
  it('is slow while it gives signs of life, and stops being so when it ends', async () => {
    const { agentId, taskId, thinking } = await halfWay()
    await watcher.look()
    expect(await nowOf(agentId)).toMatchObject({ state: 'working', slow: false })
    const { deadlineAt } = (await nowOf(agentId)) ?? {}
    expect(Date.parse(deadlineAt ?? '')).toBeGreaterThan(bench.now().getTime())

    for (let i = 0; i < 12; i++) {
      bench.pass(30 * SECOND)
      await hasBeat(agentId)
      await watcher.look()
    }
    expect(await nowOf(agentId)).toMatchObject({ state: 'working', slow: true, taskId })
    expect((await taskOf(taskId)).status).toBe('working')
    // Said once, however many times somebody looks.
    expect((await changesOf(agentId)).filter(({ slow }) => slow)).toHaveLength(1)

    thinking.open()
    await bench.until(taskId, 'done')
    expect(await nowOf(agentId)).toMatchObject({ state: 'idle', slow: false })
    await expectEventsTellItAll(bench.test.database, bench.orgId, before)
  })

  it('is not slow any more when it starts again after somebody had stopped it', async () => {
    const { agentId, taskId, thinking, second } = await halfWay()
    bench.pass(6 * MINUTE)
    await hasBeat(agentId)
    await watcher.look()
    expect(await nowOf(agentId)).toMatchObject({ state: 'working', slow: true })
    await halt(true, agentId)
    await hasGoneQuiet(agentId)
    await halt(false, agentId)
    await expect.poll(() => second().length).toBe(2)
    await watcher.look()
    expect(await nowOf(agentId)).toMatchObject({ state: 'working', slow: false })
    thinking.open()
    await bench.until(taskId, 'done')
  })

  it('whose worker has died is stuck, until another one takes it up from where it was', async () => {
    const { agentId, taskId, thinking, second } = await halfWay()
    await bench.stopWorking()
    try {
      await goBy(30 * SECOND)
      // It may be just starting again: nobody is told yet.
      expect(await nowOf(agentId)).toMatchObject({ state: 'working' })
      await goBy(30 * SECOND)
      expect(await nowOf(agentId)).toMatchObject({ state: 'stuck', slow: false, taskId })
      expect(await taskOf(taskId)).toMatchObject({ status: 'stuck' })
      const work = await workOf(taskId)
      expect(work?.summary).toContain('señales de vida')
      const waiting = { tasks: tasksOfActions, others: [waitingInTasks] }
      expect((await readWaiting(bench.marta, waiting)).items).toContainEqual(
        expect.objectContaining({ kind: 'stuck_task', id: taskId, detail: work?.summary }),
      )
      const told = (await eventsOf(bench.test.database, bench.orgId))
        .filter(isStep)
        .findLast(({ data }) => data.stepId === work?.id)
      expect(told?.data).toMatchObject({ status: 'waiting', summary: work?.summary })
      // However long it is.
      await goBy(5 * MINUTE)
      expect((await changesOf(agentId)).filter(({ state }) => state === 'stuck')).toHaveLength(1)
    } finally {
      await bench.startWorking()
    }
    await expect.poll(async () => (await nowOf(agentId))?.state).toBe('working')
    expect(await taskOf(taskId)).toMatchObject({ status: 'working' })
    // It has just taken it up again: it is not late.
    await watcher.look()
    expect(await nowOf(agentId)).toMatchObject({ slow: false })
    thinking.open()
    await bench.until(taskId, 'done')
    expect(firstCalls(taskId)).toHaveLength(1)
    expect(second()).toHaveLength(2)
    await expectEventsTellItAll(bench.test.database, bench.orgId, before)
  })

  it('is not dead because the computer has been asleep: it has the usual time to say that it is there', async () => {
    const { agentId, taskId, thinking } = await halfWay()
    await bench.stopWorking()
    try {
      await watcher.look()
      bench.pass(60 * MINUTE)
      await watcher.look()
      expect(await nowOf(agentId)).toMatchObject({ state: 'working' })
      await goBy(MINUTE)
      expect(await nowOf(agentId)).toMatchObject({ state: 'stuck' })
    } finally {
      await bench.startWorking()
    }
    thinking.open()
    await bench.until(taskId, 'done')
  })

  it('that somebody starts again is seen at it as soon as there is who does it', async () => {
    const { agentId, taskId, thinking, second } = await halfWay()
    await bench.stopWorking()
    try {
      await goBy(MINUTE)
      await resumeTask(bench.marta, taskId, { extraBudgetUsd: null })
      expect(await workOf(taskId)).toMatchObject({ status: 'waiting', stopped: null })
    } finally {
      await bench.startWorking()
    }
    await expect.poll(() => second().length).toBe(2)
    await expect.poll(async () => (await workOf(taskId))?.status).toBe('started')
    expect(await nowOf(agentId)).toMatchObject({ state: 'working', slow: false, taskId })
    thinking.open()
    await bench.until(taskId, 'done')
    await expectEventsTellItAll(bench.test.database, bench.orgId, before)
  })

  it('and whose turn has broken since then gets another one', async () => {
    const { taskId, thinking, second } = await halfWay()
    await bench.stopWorking()
    try {
      await goBy(MINUTE)
      const before = await workOf(taskId)
      expect(before).toMatchObject({ stopped: 'stuck', turnId: expect.any(String) })
      await admin.query("UPDATE flow SET state = 'broken' WHERE id = $1", [before?.turnId])
      await resumeTask(bench.marta, taskId, { extraBudgetUsd: null })
      expect((await workOf(taskId))?.turnId).not.toBe(before?.turnId)
    } finally {
      await bench.startWorking()
    }
    thinking.open()
    await bench.until(taskId, 'done')
    expect([firstCalls(taskId).length, second().length]).toEqual([1, 2])
  })

  it('that somebody starts again while it is dead goes on once, and not twice', async () => {
    const { agentId, taskId, thinking, second } = await halfWay()
    await bench.stopWorking()
    try {
      await goBy(MINUTE)
      expect((await taskOf(taskId)).status).toBe('stuck')
      await resumeTask(bench.marta, taskId, { extraBudgetUsd: null })
      expect((await taskOf(taskId)).status).toBe('working')
      // Nobody has come, so it is said again.
      await goBy(90 * SECOND)
      expect(await nowOf(agentId)).toMatchObject({ state: 'stuck' })
    } finally {
      await bench.startWorking()
    }
    thinking.open()
    await bench.until(taskId, 'done')
    expect([firstCalls(taskId).length, second().length]).toEqual([1, 2])
  })
})

it('what the model had already answered when everything died is not paid for twice, whoever starts it again', async () => {
  const agentId = await newAgent()
  const [answered, thinking] = [closedDoor(), closedDoor()]
  bench.model(async ({ kind, used }) => {
    if (kind === 'plan') return plansFor(agentId)
    if (kind !== 'work') return undefined
    if (used.length > 0) await thinking.opened
    else await answered.opened
    return used.length > 0 ? finishes('Hecho.') : uses('documents.search', { query: 'factura' })
  })
  const taskId = await bench.ask(BILL)
  await expect.poll(() => firstCalls(taskId).length).toBe(1)
  const { turnId } = (await workOf(taskId)) ?? {}
  // It answers, and what it says is saved. The worker dies just before taking it in.
  await admin.query('BEGIN')
  await admin.query('SELECT FROM task WHERE id = $1 FOR UPDATE', [taskId])
  answered.open()
  const saved = "SELECT FROM flow_step WHERE flow_id = $1 AND name = 'ask the model'"
  await expect.poll(async () => (await admin.query(saved, [turnId])).rowCount).toBe(1)
  const dying = bench.stopWorking()
  await admin.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
     WHERE datname = current_database() AND wait_event_type = 'Lock'`,
  )
  await dying
  await admin.query('ROLLBACK')
  try {
    expect((await bench.inCompany((tx) => tx.select().from(taskRound))).length).toBe(0)
    await goBy(MINUTE)
    expect((await taskOf(taskId)).status).toBe('stuck')
    await resumeTask(bench.marta, taskId, { extraBudgetUsd: null })
    expect((await taskOf(taskId)).status).toBe('working')
    expect(await workOf(taskId)).toMatchObject({ turnId, stopped: null, summary: null })
  } finally {
    await bench.startWorking()
  }
  await expect.poll(() => bench.turnsOf(taskId, 'work').length).toBe(2)
  // It is at it again, and everybody sees it.
  expect(await workOf(taskId)).toMatchObject({ status: 'started' })
  expect(await nowOf(agentId)).toMatchObject({ state: 'working' })
  thinking.open()
  await bench.until(taskId, 'done')
  expect(firstCalls(taskId)).toHaveLength(1)
  expect(bench.turnsOf(taskId, 'work')).toHaveLength(2)
  await expectEventsTellItAll(bench.test.database, bench.orgId, before)
})

describe('what nobody begins', () => {
  it('is stuck after a minute, both a task and the turn of somebody, and begins when there is who', async () => {
    const agentId = await newAgent()
    bench.model(({ kind }) => {
      if (kind === 'plan') return plansFor(agentId)
      return kind === 'work' ? finishes('Hecho.') : undefined
    })
    await halt(true, agentId)
    const planned = await bench.ask(BILL)
    await expect.poll(() => bench.kindsOf(planned)).toContain('work waiting')
    await bench.stopWorking()
    const asked = await bench.ask(BILL)
    try {
      await halt(false, agentId)
      await goBy(30 * SECOND)
      expect((await taskOf(asked)).status).toBe('queued')
      expect((await taskOf(planned)).status).toBe('working')
      await goBy(MINUTE)
      expect((await taskOf(asked)).status).toBe('stuck')
      expect((await taskOf(planned)).status).toBe('stuck')
      expect(await nowOf(agentId)).toMatchObject({ state: 'stuck', taskId: planned })
      expect(await nowOf(orchestrator.id)).toMatchObject({ state: 'stuck', taskId: asked })
      await goBy(5 * MINUTE)
      expect(await steps(asked)).toHaveLength(1)
    } finally {
      await bench.startWorking()
    }
    await bench.until(asked, 'done')
    await bench.until(planned, 'done')
    expect(await bench.kindsOf(asked)).toEqual([
      'assign skipped',
      'plan done',
      'assign done',
      'work done',
      'review done',
      'close done',
    ])
    await expectEventsTellItAll(bench.test.database, bench.orgId, before)
  })

  it('is said of whoever goes first, and not of each one that waits behind', async () => {
    const { agentId, taskId, thinking } = await halfWay()
    const next = await bench.ask(BILL)
    await expect.poll(() => bench.kindsOf(next)).toContain('work waiting')
    await bench.stopWorking()
    try {
      await goBy(5 * MINUTE)
      expect((await taskOf(taskId)).status).toBe('stuck')
      expect((await taskOf(next)).status).toBe('working')
      expect(await nowOf(agentId)).toMatchObject({ state: 'stuck', taskId })
    } finally {
      await bench.startWorking()
    }
    thinking.open()
    await bench.until(taskId, 'done')
    await bench.until(next, 'done')
  })

  it('also when it was asleep and nobody had told it to go on: whoever makes it go on does', async () => {
    const agentId = await newAgent()
    bench.model(({ kind }) => {
      if (kind === 'plan') return plansFor(agentId)
      return kind === 'work' ? finishes('Hecho.') : undefined
    })
    await halt(true, agentId)
    const taskId = await bench.ask(BILL)
    await expect.poll(() => bench.kindsOf(taskId)).toContain('work waiting')
    const { turnId } = (await workOf(taskId)) ?? {}
    const begun = "SELECT FROM flow_step WHERE flow_id = $1 AND name = 'begin or go on'"
    await expect.poll(async () => (await admin.query(begun, [turnId])).rowCount).toBe(1)
    const scope = { type: 'agent', id: agentId } as const
    const lost = { resumeWork: async () => {} }
    await haltAgents(bench.marta, { scope, halted: false, reason: null }, lost)
    await goBy(5 * MINUTE)
    expect((await taskOf(taskId)).status).toBe('stuck')
    await resumeTask(bench.marta, taskId, { extraBudgetUsd: null })
    await bench.until(taskId, 'done')
    expect(await workOf(taskId)).toMatchObject({ turnId })
  })

  it('waiting for its turn is not that: whoever goes first is at it', async () => {
    const { agentId, taskId, thinking } = await halfWay()
    const next = await bench.ask(BILL)
    await expect.poll(() => bench.kindsOf(next)).toContain('work waiting')
    await watcher.look()
    for (let i = 0; i < 6; i++) {
      bench.pass(30 * SECOND)
      await hasBeat(agentId)
      await watcher.look()
    }
    expect((await taskOf(next)).status).toBe('working')
    expect((await workOf(next))?.stopped).toBeNull()
    thinking.open()
    await bench.until(taskId, 'done')
    await bench.until(next, 'done')
  })
})

describe('something that nobody expected', () => {
  /** Breaks something of the database for as long as it lasts, which is not how a model or a tool fails. */
  async function broken<T>(table: string, check: string, during: () => Promise<T>) {
    const written = vi.spyOn(console, 'error').mockImplementation(() => {})
    await admin.query(`ALTER TABLE ${table} ADD CONSTRAINT broken CHECK (${check}) NOT VALID`)
    try {
      return await during()
    } finally {
      await admin.query(`ALTER TABLE ${table} DROP CONSTRAINT broken`)
      written.mockRestore()
    }
  }
  const stateOfFlow = async (name: string, id: string | null | undefined) => {
    const { rows } = await admin.query('SELECT state FROM flow WHERE name = $1 AND id = $2', [
      name,
      id,
    ])
    return rows[0]?.state
  }
  const onlyOne = async () => {
    const agentId = await newAgent()
    bench.model(({ kind, used }) => {
      if (kind === 'plan') return plansFor(agentId)
      if (kind !== 'work') return undefined
      return used.length === 0 ? uses('documents.search', { query: 'factura' }) : finishes('Hecho.')
    })
    return agentId
  }

  it('in the turn of an agent leaves it for a person, who can go on with it', async () => {
    const agentId = await onlyOne()
    const taskId = await broken('task_round', 'number > 1', async () => {
      const id = await bench.ask(BILL)
      await expect.poll(async () => stateOfFlow('work.turn', (await workOf(id))?.id)).toBe('broken')
      expect((await taskOf(id)).status).toBe('working')
      await watcher.look()
      return id
    })
    expect(await taskOf(taskId)).toMatchObject({ status: 'stuck' })
    expect(await nowOf(agentId)).toMatchObject({ state: 'stuck', taskId })
    const work = await workOf(taskId)
    expect(work).toMatchObject({ status: 'waiting', stopped: 'stuck', turnId: null })
    // What a database says of a failure is for the console.
    expect(work?.summary).not.toMatch(/constraint|violates|broken/)
    await goBy(5 * MINUTE)
    expect(await steps(taskId)).toHaveLength(3)

    await resumeTask(bench.marta, taskId, { extraBudgetUsd: null })
    await bench.until(taskId, 'done')
    expect((await workOf(taskId))?.id).toBe(work?.id)
    await expectEventsTellItAll(bench.test.database, bench.orgId, before)
  })

  it('between one step and the next too, although nobody was at it', async () => {
    const agentId = await onlyOne()
    const [resumed, cancelled] = await broken('task_step', "kind <> 'review'", async () => {
      const ids = [await bench.ask(BILL), await bench.ask(BILL)] as const
      for (const id of ids) await expect.poll(() => stateOfFlow('work.task', id)).toBe('broken')
      await goBy(30 * SECOND)
      expect((await taskOf(ids[0])).status).toBe('working')
      await goBy(MINUTE)
      return ids
    })
    for (const id of [resumed, cancelled]) expect((await taskOf(id)).status).toBe('stuck')
    expect(await nowOf(orchestrator.id)).toMatchObject({ state: 'stuck' })
    await cancelTask(bench.marta, cancelled)
    await resumeTask(bench.marta, resumed, { extraBudgetUsd: null })
    await bench.until(resumed, 'done')
    // What was done stays done.
    expect(bench.turnsOf(resumed, 'plan')).toHaveLength(1)
    expect(bench.turnsOf(resumed, 'work')).toHaveLength(2)
    expect(await nowOf(orchestrator.id)).toMatchObject({ state: 'idle' })
    expect(await nowOf(agentId)).toMatchObject({ state: 'idle' })
    await expectEventsTellItAll(bench.test.database, bench.orgId, before)
  })
})

describe('whoever waits for a person is neither slow nor stuck, however long it takes', () => {
  it('when it has asked something, also through another task', async () => {
    const first = await newAgent()
    const about = 'information' as const
    bench.model(({ kind, taskId, parts, used }) => {
      const isBack = parts.some((part) => part.kind === 'previous' || part.kind === 'answer')
      if (kind === 'plan') {
        if (isBack) return plans({ decision: 'close', closeReason: 'Ya está.' })
        return taskId === mother
          ? plansFor(first)
          : plans({ decision: 'ask', question: { about, text: '¿Cuál?', suggestions: [] } })
      }
      if (kind !== 'work') return undefined
      return used.length === 0
        ? uses('work.request', { text: 'Mira qué equipo falla.' })
        : finishes('Pedido.')
    })
    let mother = ''
    mother = await bench.ask(BILL)
    await expect.poll(async () => (await bench.read(mother)).childTaskIds.length).toBe(1)
    const [daughter = ''] = (await bench.read(mother)).childTaskIds
    const { questions } = await bench.until(daughter, 'waiting_person')
    await expect.poll(() => bench.kindsOf(mother)).toContain('review done')
    await expect.poll(async () => (await nowOf(orchestrator.id))?.state).toBe('waiting_person')

    const seen = await bench.inCompany(listAgentsLive)
    await goBy(2 * 60 * MINUTE, MINUTE)
    expect(await bench.inCompany(listAgentsLive)).toEqual(seen)
    expect((await taskOf(mother)).status).toBe('working')
    expect((await taskOf(daughter)).status).toBe('waiting_person')
    const answer = { optionId: null, text: 'El de la entrada.' }
    await answerQuestion(bench.marta, questions[0]?.id ?? '', answer)
    await bench.until(mother, 'done')
  })

  it('when somebody has stopped it, or it has been left for a person', async () => {
    const { agentId, taskId, thinking } = await halfWay()
    await halt(true, agentId)
    await expect.poll(async () => (await nowOf(agentId))?.halted).toBe(true)
    // The orchestrator too: what is asked for waits until somebody starts it again.
    await halt(true, orchestrator.id)
    const asked = await bench.ask(BILL)
    await expect.poll(async () => (await bench.inCompany(listAgentsLive)).length).toBeGreaterThan(0)
    await goBy(2 * 60 * MINUTE, MINUTE)
    expect(await nowOf(agentId)).toMatchObject({ state: 'working', slow: false, halted: true })
    expect((await taskOf(taskId)).status).toBe('working')
    expect((await taskOf(asked)).status).toBe('queued')
    await halt(false, orchestrator.id)
    await halt(false, agentId)
    // What it has been stopped does not count as if it had taken it.
    await hasBeat(agentId)
    await watcher.look()
    expect(await nowOf(agentId)).toMatchObject({ slow: false })
    thinking.open()
    await bench.until(taskId, 'done')
    await bench.until(asked, 'done')

    bench.model(({ kind }) => (kind === 'plan' ? plansFor(agentId) : undefined))
    const poor = await bench.ask(BILL, { budgetUsd: 0.001 })
    await bench.until(poor, 'budget_stopped')
    await goBy(2 * 60 * MINUTE, MINUTE)
    expect((await taskOf(poor)).status).toBe('budget_stopped')
    await cancelTask(bench.marta, poor)
  })
})

it.each([
  ['api', 'API en '],
  ['worker', 'Worker en marcha'],
])(
  'the %s, started for real, looks after it from the beginning',
  async (role, ready) => {
    const agentId = await newAgent()
    await bench.stopWorking()
    try {
      // What it was for is not there: somebody has to be told at once.
      const taskId = await bench.inCompany(async (tx) => {
        const id = await addTask(tx)
        const turnId = crypto.randomUUID()
        await addStep(tx, { taskId: id, agentId, turnId, status: 'started', startedAt: new Date() })
        return id
      })
      const env = {
        PARLIX_ROLE: role,
        PARLIX_DB_NAME: bench.test.config.name,
        PARLIX_API_PORT: String(await freePort()),
        PARLIX_AUTH_SECRET: 'secreto-'.repeat(6),
        OPENROUTER_API_KEY: '',
      }
      const server = await startProcess('src/main.ts', env, ready)
      await expect.poll(async () => (await taskOf(taskId)).status).toBe('stuck')
      expect(server.said()).not.toContain('No se ha podido')
      await cancelTask(bench.marta, taskId)
    } finally {
      await stopProcesses()
      await bench.startWorking()
    }
  },
  60_000,
)

it('when somebody comes just as it was going to be said, nothing is', async () => {
  const { agentId, taskId, thinking } = await halfWay()
  await bench.stopWorking()
  try {
    let comes = false
    const { withOrg } = bench.test.database
    const late = openWatcher({
      now: bench.now,
      listCompanies: async () => [bench.orgId],
      database: {
        async withOrg(orgId, run, options) {
          const result = await withOrg(orgId, run, options)
          if (comes) await bench.inCompany((tx) => beat(tx, agentId, bench.now()))
          return result
        },
      },
    })
    await late.look()
    bench.pass(MINUTE)
    comes = true
    await late.look()
    expect(await nowOf(agentId)).toMatchObject({ state: 'working' })
    expect((await taskOf(taskId)).status).toBe('working')
  } finally {
    await bench.startWorking()
  }
  thinking.open()
  await bench.until(taskId, 'done')
})

it('when two are looking at once, it is done once', async () => {
  const { agentId, taskId, thinking } = await halfWay()
  await bench.stopWorking()
  try {
    const both = [bench.watcher(), bench.watcher()]
    await Promise.all(both.map((one) => one.look()))
    bench.pass(MINUTE)
    await Promise.all(both.map((one) => one.look()))
    await Promise.all(both.map((one) => one.look()))
    expect(await nowOf(agentId)).toMatchObject({ state: 'stuck' })
    expect((await changesOf(agentId)).filter(({ state }) => state === 'stuck')).toHaveLength(1)
  } finally {
    await bench.startWorking()
  }
  thinking.open()
  await bench.until(taskId, 'done')
})
