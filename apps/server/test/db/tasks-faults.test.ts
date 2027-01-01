import type { AgentLive } from '@office/contracts/api'
import { APICallError } from 'ai'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { listAgentsLive } from '../../src/modules/agents/index.ts'
import { taskRound } from '../../src/modules/work/tables.ts'
import { addAgent, lastChange } from './agents.ts'
import { type Browser, openTestApp, type TestApp } from './app.ts'
import {
  finishes,
  openTaskBench,
  plans,
  plansFor,
  says,
  type TaskBench,
  uses,
} from './task-bench.ts'
import { door } from './waiting.ts'
import { agentCalled, expectEventsTellItAll, stepsOf } from './work.ts'

// What happens to a task when something around it goes wrong or changes: the model that does not answer, the
// agent that somebody stops, moves or deletes from the screen.

/** How long is waited before each time that a model is asked again. */
const waitsMs = [0, 20, 20, 20]
let bench: TaskBench
let app: TestApp
let marta: Browser
let before: AgentLive[]
beforeAll(async () => {
  bench = await openTaskBench({ waitsMs })
  before = await bench.inCompany(listAgentsLive)
  app = await openTestApp(bench.test)
  marta = (await app.signedIn({ name: 'Marta', orgId: bench.orgId, role: 'owner' })).browser
})
afterEach(() => bench.model(() => undefined))
afterAll(async () => {
  await app?.close()
  await bench?.close()
})

const BILL = 'Mira qué vencimiento tiene la factura de la tarifa.'
const accounts = agentCalled('Agente de administración')
const support = agentCalled('Agente de atención')
const nowOf = async (agentId: string) =>
  (await bench.inCompany(listAgentsLive)).find((agent) => agent.agentId === agentId)
const steps = (taskId: string) => stepsOf(bench.test.database, bench.orgId, taskId)
const workOf = async (taskId: string) => (await steps(taskId)).find(({ kind }) => kind === 'work')
/** Of support, and with nothing left from other tests. */
const newAgent = (name = 'Agente') =>
  bench.inCompany((tx) =>
    addAgent(tx, {
      name: `${name} ${crypto.randomUUID().slice(0, 6)}`,
      departmentId: support.departmentId,
      tools: ['documents.search', 'work.request'],
    }),
  )
const roundsOf = (stepId: string) =>
  bench.inCompany((tx) => tx.select().from(taskRound).where(eq(taskRound.stepId, stepId)))

const fault = (statusCode: number) =>
  new APICallError({
    message: 'no va',
    url: 'https://modelo.example',
    requestBodyValues: { secreto: 'lo que se le ha dado' },
    statusCode,
    responseBody: 'algo que nadie tiene que ver',
  })

describe('a model that does not answer', () => {
  it('is asked again, and nothing of what was done is lost', async () => {
    let failures = 0
    bench.model(({ kind, used }) => {
      if (kind !== 'work' || used.length === 0 || failures === 3) return undefined
      failures++
      throw fault(503)
    })
    const taskId = await bench.ask(BILL)
    await bench.until(taskId, 'done')
    expect(failures).toBe(3)
    // Of the first answer, which had been paid for, there was no need to ask again.
    expect(bench.turnsOf(taskId, 'work').filter(({ used }) => used.length === 0)).toHaveLength(1)
  })

  it('after four times in a row is left for a person, who gets to know why', async () => {
    bench.model(({ kind, used }) => {
      if (kind === 'work' && used.length > 0) throw fault(503)
      return undefined
    })
    const taskId = await bench.ask(BILL)
    await bench.until(taskId, 'stuck')
    expect(bench.turnsOf(taskId, 'work').filter(({ used }) => used.length > 0)).toHaveLength(4)
    const work = await workOf(taskId)
    expect(work).toMatchObject({ status: 'waiting', stopped: 'stuck', turnId: null })
    expect(work?.summary).toMatch(/El modelo no contesta.*4 veces/)
    expect(JSON.stringify(work)).not.toMatch(/nadie tiene que ver|se le ha dado/)
    expect(await roundsOf(work?.id ?? '')).toHaveLength(1)
    expect(await nowOf(accounts.id)).toMatchObject({ state: 'stuck', taskId })

    // Its queue is free: the next one is not to blame.
    bench.model(() => undefined)
    await bench.until(await bench.ask(BILL), 'done')
    expect(await nowOf(accounts.id)).toMatchObject({ state: 'stuck', taskId })
    await expectEventsTellItAll(bench.test.database, bench.orgId, before)
  })

  it('is not asked again when it would say the same', async () => {
    bench.model(({ kind }) => {
      if (kind === 'plan') throw fault(401)
      return undefined
    })
    const taskId = await bench.ask(BILL)
    await bench.until(taskId, 'stuck')
    expect(bench.turnsOf(taskId, 'plan')).toHaveLength(1)
  })

  it('or takes too long, is as if it had not answered', async () => {
    const never = door()
    bench.timeout(50)
    bench.model(async ({ kind, taskId }) => {
      if (kind === 'plan' && taskId === late) await never.opened
      return undefined
    })
    let late = ''
    late = await bench.ask(BILL)
    await bench.until(late, 'stuck')
    bench.timeout(null)
    never.open()
    // Under load, one may have been cut before it got to the model.
    expect(bench.turnsOf(late, 'plan').length).toBeLessThanOrEqual(4)
    const [plan] = await steps(late)
    expect(plan?.summary).toMatch(/tarda demasiado.*4 veces/)
  })
})

it('whoever waits to ask again does not take the place of whoever could be thinking', async () => {
  const before = [...waitsMs]
  waitsMs.fill(60_000, 1)
  try {
    const failing = await Promise.all([1, 2, 3, 4].map(() => newAgent('Falla')))
    const other = await newAgent()
    bench.model(({ kind, agent, parts }) => {
      const { text = '' } = parts.find((part) => part.kind === 'task') ?? {}
      if (kind === 'plan') return plansFor(failing[Number(text)] ?? other)
      if (kind === 'work' && agent.startsWith('Falla')) throw fault(503)
      return kind === 'work' ? finishes('Hecho.') : undefined
    })
    const left: string[] = []
    for (const index of failing.keys()) left.push(await bench.ask(String(index)))
    for (const taskId of left) {
      await expect.poll(async () => (await workOf(taskId))?.tries).toBe(1)
    }
    await bench.until(await bench.ask(BILL), 'done')
    for (const taskId of left) {
      expect((await marta.call('cancelTask', { params: { taskId } })).status).toBe(200)
    }
  } finally {
    waitsMs.splice(0, before.length, ...before)
  }
})

describe('a model that does not answer what it is asked', () => {
  it('when it reviews, the work goes on and says that nobody has looked at it', async () => {
    bench.model(({ kind }) => {
      if (kind === 'review') return says('Me parece bien.')
      return kind === 'work' ? finishes('La factura vence en marzo.') : undefined
    })
    const taskId = await bench.ask(BILL)
    const { result } = await bench.until(taskId, 'done')
    expect(bench.turnsOf(taskId, 'review')).toHaveLength(2)
    expect(await bench.kindsOf(taskId)).toContain('review failed')
    expect(result).toContain('La factura vence en marzo.')
    expect(result).toContain('No se ha podido revisar')
  })

  it('when it plans, a person says whose it is', async () => {
    bench.model(({ kind }) => (kind === 'plan' ? says('Ya veré.') : undefined))
    const taskId = await bench.ask(BILL)
    const { questions } = await bench.until(taskId, 'waiting_person')
    expect(bench.turnsOf(taskId, 'plan')).toHaveLength(2)
    expect(questions).toMatchObject([{ about: 'responsibility', status: 'pending' }])
  })
})

it('a tool that breaks half way spoils nothing else, and nobody gets to see with what', async () => {
  const admin = await bench.test.connect('admin')
  const written = vi.spyOn(console, 'error').mockImplementation(() => {})
  await admin.query("ALTER TABLE document ADD CONSTRAINT broken CHECK (kind <> 'offer') NOT VALID")
  try {
    const failures: (string | null)[] = []
    bench.model(({ kind, used }) => {
      const last = used.at(-1)
      if (kind !== 'work' || last?.tool !== 'offers.prepare') return undefined
      failures.push(last.failed)
      return finishes('No he podido prepararla.', ['La oferta'])
    })
    const taskId = await bench.ask(
      'Prepara una oferta para climatizar un local de 60 m² con falso techo.',
    )
    const { result, documentIds } = await bench.until(taskId, 'done')
    expect(failures).toEqual([expect.stringContaining('La herramienta ha fallado')])
    expect(documentIds).toEqual([])
    expect(result).toContain('La oferta')
    // What a database says of a failure has what was being saved in it.
    expect(written).toHaveBeenCalled()
    expect(written.mock.calls.join()).not.toMatch(/60 m²|Failing row/)
  } finally {
    await admin.query('ALTER TABLE document DROP CONSTRAINT broken')
    written.mockRestore()
    await admin.end()
  }
})

it('when it is the database that has no room, it is done again later, and nobody is told that it failed', async () => {
  const admin = await bench.test.connect('admin')
  const written = vi.spyOn(console, 'error').mockImplementation(() => {})
  await admin.query(`
    CREATE SEQUENCE no_room_times;
    CREATE FUNCTION no_room() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS
      $$ BEGIN PERFORM nextval('no_room_times'); RAISE EXCEPTION 'no room' USING ERRCODE = '53100'; END $$;
    CREATE TRIGGER no_room BEFORE INSERT ON task FOR EACH ROW
      WHEN (NEW.origin = 'agent') EXECUTE FUNCTION no_room()`)
  try {
    const failures: (string | null)[] = []
    const agentId = await newAgent()
    bench.model(({ kind, used, parts }) => {
      const isBack = parts.some((part) => part.kind === 'previous')
      const isDaughter = parts.some(({ text }) => text === 'Mira qué equipo falla.')
      if (kind === 'plan') {
        return isBack || isDaughter
          ? plans({ decision: 'close', closeReason: 'Ya.' })
          : plansFor(agentId)
      }
      if (kind !== 'work') return undefined
      if (used.length === 0) return uses('work.request', { text: 'Mira qué equipo falla.' })
      failures.push(...used.map(({ failed }) => failed))
      return finishes('Pedido.')
    })
    const taskId = await bench.ask(BILL)
    // What has been undone does not leave anything behind, except for this.
    const times = 'SELECT FROM no_room_times WHERE last_value > 1'
    await expect.poll(async () => (await admin.query(times)).rowCount).toBe(1)
    expect(failures).toEqual([])
    await admin.query('DROP TRIGGER no_room ON task')
    const { childTaskIds } = await bench.until(taskId, 'done')
    expect(childTaskIds).toHaveLength(1)
    expect(failures).toEqual([null])
  } finally {
    await admin.query('DROP FUNCTION no_room CASCADE')
    await admin.query('DROP SEQUENCE no_room_times')
    written.mockRestore()
    await admin.end()
  }
})

describe('what somebody does with an agent from the screen', () => {
  const halt = async (halted: boolean, scope: { type: 'agent' | 'department'; id: string }) => {
    const { status } = await marta.call('haltAgents', { body: { scope, halted, reason: null } })
    expect(status).toBe(200)
  }
  /** One of its own, to do with it whatever is needed. */
  /** It asks for something, is stopped meanwhile, and only ends if it can go on. */
  const stoppedHalfWay = async (agentId: string, stop: () => Promise<unknown>) => {
    bench.model(async ({ kind, used }) => {
      if (kind === 'plan') return plansFor(agentId)
      if (kind !== 'work') return undefined
      if (used.length > 0) return finishes('Hecho.')
      await stop()
      return uses('documents.search', { query: 'factura' })
    })
    const taskId = await bench.ask(BILL)
    await expect.poll(async () => (await nowOf(agentId))?.halted).toBe(true)
    return taskId
  }

  it('starting it again wakes what it had half done', async () => {
    const agentId = await newAgent()
    const scope = { type: 'agent', id: agentId } as const
    const taskId = await stoppedHalfWay(agentId, () => halt(true, scope))
    await halt(false, scope)
    await bench.until(taskId, 'done')
  })

  it('and so does taking it out of a department that is stopped', async () => {
    const agentId = await newAgent()
    const scope = { type: 'department', id: support.departmentId ?? '' } as const
    const taskId = await stoppedHalfWay(agentId, () => halt(true, scope))
    const { status } = await marta.call('updateAgent', {
      params: { agentId },
      body: {
        name: 'Agente que se muda',
        departmentId: accounts.departmentId ?? '',
        color: '#335577',
        instructions: '',
        tools: ['documents.search'],
        autonomy: null,
        perTaskUsd: null,
        perDayUsd: null,
        basedOn: await bench.inCompany((tx) => lastChange(tx, agentId)),
      },
    })
    expect(status).toBe(200)
    await bench.until(taskId, 'done')
    await halt(false, scope)
  })

  it('nobody deletes it with something in its queue, and is told what it is', async () => {
    const agentId = await newAgent()
    const thinking = door()
    bench.model(async ({ kind }) => {
      if (kind === 'plan') return plansFor(agentId)
      if (kind === 'work') await thinking.opened
      return kind === 'work' ? finishes('Hecho.') : undefined
    })
    const taskId = await bench.ask(BILL)
    await expect.poll(() => bench.kindsOf(taskId)).toContain('work started')
    const { task } = await bench.read(taskId)
    const remove = () => marta.call('deleteAgent', { params: { agentId } })
    const { status, error } = await remove()
    expect([status, error?.message]).toEqual([409, expect.stringContaining(`«${task.title}»`)])
    thinking.open()
    await bench.until(taskId, 'done')
    expect((await remove()).status).toBe(200)
  })

  it('and if something that was asked for is still on its way, it goes into the plan that comes after it', async () => {
    const [first, gone, other] = [await newAgent(), await newAgent(), await newAgent()]
    const never = door()
    let mother = ''
    bench.model(async ({ kind, taskId, used, parts }) => {
      const isMother = taskId === mother
      if (kind === 'plan') {
        if (!isMother) return plansFor(other)
        return parts.some((part) => part.kind === 'previous')
          ? plans({ decision: 'close', closeReason: 'No hay más que hacer.' })
          : plansFor(first, gone)
      }
      if (kind !== 'work') return undefined
      if (!isMother) {
        await never.opened
        return finishes('Falla el servidor de copias.')
      }
      if (used.length === 0) return uses('work.request', { text: 'Mira qué equipo falla.' })
      const { status } = await marta.call('deleteAgent', { params: { agentId: gone } })
      expect(status).toBe(200)
      return finishes('Lo he pedido.')
    })
    mother = await bench.ask(BILL)
    try {
      await expect.poll(() => bench.turnsOf(mother, 'plan').length).toBe(2)
      await expect.poll(async () => (await bench.kindsOf(mother)).at(-1)).toBe('plan done')
    } finally {
      never.open()
    }
    await bench.until(mother, 'done')
    const said = bench.turnsOf(mother, 'plan').map(({ parts }) => JSON.stringify(parts))
    const isThere = said.map((text) => text.includes('Falla el servidor de copias.'))
    expect(isThere).toEqual([false, false, true])
    // Of what is still being done nothing can be told, and least of all that it has not been done.
    expect(said[1]).not.toContain('No ha llegado a hacerse.')
  })

  it('if it is gone before its part begins, the orchestrator plans again', async () => {
    const agentId = await newAgent()
    bench.model(async ({ kind, parts }) => {
      if (kind === 'plan') {
        return parts.some((part) => part.kind === 'previous')
          ? undefined
          : plansFor(accounts.id, agentId)
      }
      if (kind !== 'work') return undefined
      const { status } = await marta.call('deleteAgent', { params: { agentId } })
      expect(status).toBe(200)
      return finishes('Mi parte está.')
    })
    const taskId = await bench.ask(BILL)
    await bench.until(taskId, 'done')
    expect(await bench.kindsOf(taskId)).toEqual([
      'plan done',
      'assign done',
      'work done',
      'review done',
      'plan done',
      'close done',
    ])
  })
})
