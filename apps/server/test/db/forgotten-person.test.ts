import { brisaNorteDocuments } from '@office/testkit'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished } from 'vitest'
import { flowsDatabase } from '../../src/db/index.ts'
import { flow } from '../../src/flows/tables.ts'
import {
  addToContext,
  compileContext,
  readContext,
  toolResultPiece,
} from '../../src/modules/agents/index.ts'
import { findInDirectory } from '../../src/modules/people/index.ts'
import { findToChange } from '../../src/modules/people/manage.ts'
import { task, taskRound, type WorkDone } from '../../src/modules/work/tables.ts'
import { addAgent } from './agents.ts'
import { openTestApp, type TestApp } from './app.ts'
import { type Browser, createPerson } from './people.ts'
import {
  type AskedTurn,
  finishes,
  openTaskBench,
  plans,
  plansFor,
  reviews,
  type TaskBench,
  uses,
} from './task-bench.ts'
import { door, untilWaiting } from './waiting.ts'
import { addStep, addTask, agentCalled, stepsOf } from './work.ts'

// What is left of somebody once their record is deleted: their name, where it was decided that it stays, and
// nothing else. Agents look records up, so a copy of them is in what each one had in front.

const JOB = 'Archivera de glaciares'
const CHANNEL = 'boya septentrional'
const SALES = agentCalled('Agente de marketing').departmentId ?? ''

let bench: TaskBench
let app: TestApp
let marta: Browser
/** Whoever sees everything: in our database, and in the one of DBOS. */
let admins: Awaited<ReturnType<TaskBench['test']['connect']>>[]
beforeAll(async () => {
  bench = await openTaskBench()
  app = await openTestApp(bench.test)
  admins = [
    await bench.test.connect('admin'),
    await bench.test.connect('admin', flowsDatabase(bench.test.config)),
  ]
  const options = { orgId: bench.orgId, role: 'owner' } as const
  marta = (await app.signedIn({ name: 'Marta Quiroga', ...options })).browser
})
afterEach(() => bench.model(() => undefined))
afterAll(async () => {
  await app?.close()
  await bench?.close()
})

/** Somebody with a job and a channel that are nowhere else, and a colleague that turns up with them. */
async function newPeople() {
  const surname = `Quintana${crypto.randomUUID().slice(0, 8)}`
  const channel = { kind: 'chat', value: CHANNEL } as const
  const gone = await createPerson(marta, `Zoraida ${surname}`, { jobTitle: JOB, channel })
  const stays = await createPerson(marta, `Yolanda ${surname}`, { jobTitle: 'Fogonera' })
  expect([gone.status, stays.status]).toEqual([200, 200])
  return { surname, gone: gone.data.id, stays: stays.data.id }
}
const remove = (personId: string) => marta.call('deletePerson', { params: { personId } })
async function removed(personId: string) {
  expect((await remove(personId)).status).toBe(200)
}
const newAgent = () =>
  bench.inCompany((tx) =>
    addAgent(tx, {
      name: `Agente ${crypto.randomUUID().slice(0, 6)}`,
      departmentId: SALES,
      tools: ['directory.find', 'offers.prepare', 'work.request'],
    }),
  )

/** All the tables where the job or the channel can be read, ours and those of DBOS, whoever looks. */
async function whereIs(): Promise<string[]> {
  const found: string[] = []
  for (const admin of admins) {
    const { rows } = await admin.query<{ name: string }>(
      `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
       WHERE schemaname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1`,
    )
    for (const { name } of rows) {
      const { rowCount } = await admin.query(
        `SELECT FROM ${name} AS one WHERE one::text ILIKE ANY ($1) LIMIT 1`,
        [[JOB, CHANNEL].map((text) => `%${text}%`)],
      )
      if (rowCount) found.push(name)
    }
  }
  return found
}
/** What a turn has got to read, whole. */
const readBy = (turn: AskedTurn | undefined) => JSON.stringify(turn).toLowerCase()
const saysIt = (text: string) =>
  [JOB, CHANNEL].filter((one) => text.toLowerCase().includes(one.toLowerCase()))
const workOf = async (taskId: string) => {
  const steps = await stepsOf(bench.test.database, bench.orgId, taskId)
  const work = steps.find(({ kind }) => kind === 'work')
  if (!work) throw new Error('Nadie ha hecho nada')
  return work
}
const contextOf = async (stepId: string) => {
  const given = await bench.inCompany((tx) => readContext(tx, stepId))
  if (!given) throw new Error('Ese paso no tenía nada delante')
  return given
}
const offer = {
  title: 'Climatización para Gestoría Ibáñez',
  client: { name: 'Ramón Ibáñez', company: 'Gestoría Ibáñez' },
  lines: [
    {
      concept: 'Split de pared 2,5 kW',
      quantity: 2,
      unit: 'ud',
      unitPriceEur: 620,
      documentId: brisaNorteDocuments[0]?.id ?? '',
    },
  ],
  conditions: [],
  assumptions: [],
}

it('leaves nothing of what was looked up of them, not even what was about somebody else too', async () => {
  const { surname, gone, stays } = await newPeople()
  const agentId = await newAgent()
  bench.model(({ kind, used }) => {
    if (kind === 'plan') return plansFor(agentId)
    if (kind !== 'work') return undefined
    if (used.length === 0) return uses('directory.find', { query: surname })
    // And once only the one who stays.
    if (used.length === 1) return uses('directory.find', { query: `Yolanda ${surname}` })
    return finishes('Hecho.')
  })
  const taskId = await bench.ask('¿Quién lleva esto?')
  await bench.until(taskId, 'done')
  const { id } = await workOf(taskId)
  const before = await contextOf(id)
  const aboutHer = ({ dataUsed }: (typeof before.pieces)[number]) =>
    dataUsed.some((data) => data.id === stays)
  expect(before.pieces.filter(aboutHer)).toHaveLength(2)
  expect(await whereIs()).toEqual(['public.person', 'public.step_context_part'])

  await removed(gone)
  expect(await whereIs()).toEqual([])
  const after = await contextOf(id)
  const isOfThem = ({ dataUsed }: (typeof before.pieces)[number]) =>
    dataUsed.some((data) => data.kind === 'person' && data.id === gone)
  expect(before.pieces.filter(isOfThem)).toHaveLength(1)
  expect(after.pieces).toEqual(
    before.pieces.map((piece) =>
      isOfThem(piece)
        ? { ...piece, part: { ...piece.part, text: 'Se borró con la ficha de una persona.' } }
        : piece,
    ),
  )
  const { data } = await marta.call('getStepContext', { params: { taskId, stepId: id } })
  const ofThem = before.pieces.findIndex(isOfThem)
  expect(data.parts.map(({ withheld }) => withheld)).toEqual(
    before.pieces.map((_, index) => index === ofThem),
  )
  await removed(stays)
})

describe('a turn that is half way', () => {
  it('goes on without it, and without what had been written with it in front', async () => {
    const { surname, gone } = await newPeople()
    const agentId = await newAgent()
    const [asked, thinking] = [door(), door()]
    let calls = 0
    bench.model(async ({ kind }) => {
      if (kind === 'plan') return plansFor(agentId)
      if (kind !== 'work') return undefined
      calls += 1
      if (calls === 1) return uses('directory.find', { query: surname })
      if (calls === 2) return uses('offers.prepare', offer)
      // What it says from here on may have come out of the record.
      if (calls === 3) return uses('directory.find', { query: `${JOB} en ${CHANNEL}` })
      if (calls === 4) {
        asked.open()
        await thinking.opened
        return finishes(`Lo lleva la ${JOB}, en ${CHANNEL}.`)
      }
      return finishes('Hecho, sin saber quién lo lleva.')
    })
    const taskId = await bench.ask('Prepara la oferta y di quién la lleva.')
    await asked.opened
    expect(saysIt(readBy(bench.turnsOf(taskId, 'work').at(-1)))).toEqual([JOB, CHANNEL])

    await removed(gone)
    // Nobody waits for that answer any more. It is cut at once, and not when something else happens.
    await expect.poll(() => calls, { timeout: 4000 }).toBe(5)
    await bench.until(taskId, 'done')
    thinking.open()
    const last = bench.turnsOf(taskId, 'work').at(-1)
    expect(saysIt(readBy(last))).toEqual([])
    expect(last?.used).toEqual([])
    expect(last?.parts.filter(({ kind }) => kind === 'tool_result')).toHaveLength(3)
    expect(last?.parts.map(({ title }) => title)).toContain('Se ha borrado una ficha')
    // It knows what it had already done, and it is still its own.
    const { outcome } = await workOf(taskId)
    const { documentIds } = outcome as WorkDone
    expect(documentIds).toHaveLength(1)
    expect(readBy(last)).toContain(documentIds[0])
    await expect.poll(whereIs).toEqual([])
  })

  it('does not do what it had asked for with it in front, although it is stopped meanwhile', async () => {
    const { surname, gone } = await newPeople()
    const agentId = await newAgent()
    const halt = async (halted: boolean) => {
      const scope = { type: 'agent', id: agentId } as const
      const { status } = await marta.call('haltAgents', { body: { scope, halted, reason: null } })
      expect(status).toBe(200)
    }
    // It is stopped in the same moment in which what it has asked for is written down. A bit earlier the call would
    // be cut, and there would be nothing written; a bit later, it would be already done.
    const [admin] = admins
    await admin?.query(`
      CREATE FUNCTION public.stop_it() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.calls::text LIKE '%${CHANNEL}%' THEN
          INSERT INTO halt (org_id, agent_id, level, halted_by)
          VALUES (NEW.org_id, '${agentId}', 'department', '{"type":"system","id":null,"label":"Prueba"}');
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER stop_it AFTER INSERT ON task_round FOR EACH ROW EXECUTE FUNCTION public.stop_it()`)
    onTestFinished(async () => {
      await admin?.query('DROP TRIGGER stop_it ON task_round; DROP FUNCTION public.stop_it()')
    })
    let calls = 0
    bench.model(({ kind }) => {
      if (kind === 'plan') return plansFor(agentId)
      if (kind !== 'work') return undefined
      calls += 1
      if (calls === 1) return uses('directory.find', { query: surname })
      if (calls > 2) return finishes('Hecho.')
      return uses('work.request', { text: `Pregunta a la ${JOB}, en ${CHANNEL}.` })
    })
    const taskId = await bench.ask('¿Quién lleva esto?')
    await expect
      .poll(async () => {
        const step = (await bench.kindsOf(taskId)).includes('work started')
        const rounds = step ? await roundsOf((await workOf(taskId)).id) : []
        return rounds.map(({ calls: asked, results }) => [asked.length, results.length])
      })
      .toEqual([
        [1, 1],
        [1, 0],
      ])

    // And now as people do, for everybody to know it.
    await halt(true)

    await removed(gone)
    // Nobody is waiting for it to go on: what it has said so far is gone all the same.
    await expect.poll(whereIs).toEqual([])
    const open = await bench.inCompany((tx) =>
      tx
        .select({ queue: flow.queue })
        .from(flow)
        .where(and(eq(flow.name, 'work.turn'), inArray(flow.state, ['waiting', 'running']))),
    )
    expect(open, 'uno, y en la fila de su agente').toEqual([{ queue: agentId }])
    await halt(false)
    await bench.until(taskId, 'done')
    const daughters = await bench.inCompany((tx) =>
      tx.select().from(task).where(eq(task.parentTaskId, taskId)),
    )
    expect(daughters).toEqual([])
    expect(saysIt(readBy(bench.turnsOf(taskId, 'work').at(-1)))).toEqual([])
    expect(await whereIs()).toEqual([])
  })

  it('also when it is somebody else who looks at what was done', async () => {
    const { surname, gone } = await newPeople()
    const agentId = await newAgent()
    const [asked, thinking] = [door(), door()]
    let looks = 0
    bench.model(async ({ kind, used }) => {
      if (kind === 'plan') return plansFor(agentId)
      if (kind === 'work') {
        return used.length === 0 ? uses('directory.find', { query: surname }) : finishes('Hecho.')
      }
      looks += 1
      if (looks > 1) return reviews()
      asked.open()
      await thinking.opened
      return reviews(`Falta avisar a la ${JOB}, en ${CHANNEL}.`)
    })
    const taskId = await bench.ask('¿Quién lleva esto?')
    await asked.opened
    await removed(gone)
    thinking.open()
    await bench.until(taskId, 'done')
    const [first, second, ...more] = bench.turnsOf(taskId, 'review')
    expect([saysIt(readBy(first)), saysIt(readBy(second)), more]).toEqual([[JOB, CHANNEL], [], []])
    await expect.poll(whereIs).toEqual([])
  })
})

describe('what somebody who had looked them up has asked for or left done', () => {
  const ORDER = 'Mide la sala de servidores: son 4 x 3 m.'
  const DONE = 'La oferta está preparada, falta la medida.'
  const MEASURED = 'Hacen falta 2,5 kW.'

  it.each([
    { whose: 'the daughter', kind: 'plan', says: [ORDER] },
    { whose: 'the daughter', kind: 'work', says: [ORDER] },
    { whose: 'the mother', kind: 'plan', says: [DONE, MEASURED] },
  ] as const)(
    'is still there for whoever is at it: $kind of $whose',
    async ({ whose, kind: at, says }) => {
      const { surname, gone } = await newPeople()
      const [agentId, helper] = [await newAgent(), await newAgent()]
      const [asked, thinking] = [door(), door()]
      let [mother, held] = ['', '']
      bench.model(async ({ taskId, kind, used, parts }) => {
        const isMother = taskId === mother
        const isAgain = parts.some((part) => part.kind === 'previous')
        if (kind === at && (whose === 'the mother' ? isMother && isAgain : !isMother) && !held) {
          held = taskId
          asked.open()
          await thinking.opened
        }
        if (kind === 'plan') {
          if (!isMother)
            return plans({ steps: [{ agentId: helper, title: 'Medir', instruction: ORDER }] })
          return isAgain ? undefined : plansFor(agentId)
        }
        if (kind !== 'work') return undefined
        if (!isMother) return finishes(MEASURED)
        if (used.length === 0) return uses('directory.find', { query: surname })
        return used.length === 1 ? uses('work.request', { text: ORDER }) : finishes(DONE)
      })
      mother = await bench.ask('¿Quién lleva esto?')
      await asked.opened
      await removed(gone)
      thinking.open()
      await bench.until(mother, 'done')
      // Not in the title, which stays whatever happens.
      const textsIn = (parts: readonly { text: string }[]) =>
        parts.map(({ text }) => text).join(' ')
      const last = textsIn(bench.turnsOf(held, at).at(-1)?.parts ?? [])
      for (const one of says) expect(last).toContain(one)
      const steps = await stepsOf(bench.test.database, bench.orgId, held)
      const given = await contextOf(steps.findLast(({ kind }) => kind === at)?.id ?? '')
      const kept = textsIn(given.pieces.map(({ part }) => part))
      for (const one of says) expect(kept).toContain(one)
      await expect.poll(whereIs).toEqual([])
    },
  )
})

/** A turn that is at it, and has already looked them up. */
async function halfWay(surname: string) {
  const agentId = await newAgent()
  const [asked, thinking] = [door(), door()]
  bench.model(async ({ kind, used }) => {
    if (kind === 'plan') return plansFor(agentId)
    if (kind !== 'work') return undefined
    if (used.length === 0) return uses('directory.find', { query: surname })
    asked.open()
    await thinking.opened
    return finishes('Hecho.')
  })
  const taskId = await bench.ask('¿Quién lleva esto?')
  await asked.opened
  return { taskId, stepId: (await workOf(taskId)).id, thinking }
}

const roundsOf = (stepId: string) =>
  bench.inCompany((tx) =>
    tx.select().from(taskRound).where(eq(taskRound.stepId, stepId)).orderBy(taskRound.number),
  )

describe('somebody who is being looked up while their record is deleted', () => {
  const look = (
    { surname, stepId }: { surname: string; stepId: string },
    meanwhile = () => Promise.resolve(),
  ) =>
    bench.inCompany(async (tx) => {
      // Whoever waits for somebody here may be waiting for whoever waits for them.
      await tx.execute(sql`SET LOCAL lock_timeout = '2s'`)
      const turn = { agent: { id: crypto.randomUUID(), name: 'Prueba' }, taskId: null }
      const { output, dataUsed } = await findInDirectory(
        tx,
        { ...turn, departments: [] },
        { query: surname },
      )
      const result = { callId: '1', tool: 'directory.find' as const, output }
      await addToContext(tx, stepId, [toolResultPiece(result, dataUsed)])
      await meanwhile()
      return output.people.map(({ personId }) => personId)
    })
  it('is forgotten too by whoever had not saved it yet', async () => {
    const { surname, gone, stays } = await newPeople()
    const { taskId, stepId, thinking } = await halfWay('Nadie que se llame así')
    const [looked, saved] = [door(), door()]
    const looking = look({ surname, stepId }, async () => {
      looked.open()
      await saved.opened
    })
    await looked.opened
    const deleting = remove(gone)
    await untilWaiting(bench.test, 1, deleting)
    saved.open()
    expect((await looking).toSorted()).toEqual([gone, stays].toSorted())
    expect((await deleting).status).toBe(200)
    thinking.open()
    await bench.until(taskId, 'done')
    await expect.poll(whereIs).toEqual([])
  })

  it('is still found while somebody is only changing it', async () => {
    const { surname, gone, stays } = await newPeople()
    const { taskId, stepId, thinking } = await halfWay('Nadie que se llame así')
    const [held, release] = [door(), door()]
    const changing = bench.inCompany(async (tx) => {
      await findToChange(tx, gone)
      held.open()
      await release.opened
    })
    await held.opened
    try {
      expect((await look({ surname, stepId })).toSorted()).toEqual([gone, stays].toSorted())
    } finally {
      release.open()
      await changing
    }
    await removed(gone)
    thinking.open()
    await bench.until(taskId, 'done')
    await expect.poll(whereIs).toEqual([])
  })

  it('is not found any more, and nobody waits to get to know', async () => {
    const { surname, gone, stays } = await newPeople()
    const { taskId, stepId, thinking } = await halfWay(surname)
    const release = door()
    const held = door()
    const holding = bench.inCompany(async (tx) => {
      await tx.select().from(task).where(eq(task.id, taskId)).for('update')
      held.open()
      await release.opened
    })
    await held.opened
    const deleting = remove(gone)
    await untilWaiting(bench.test, 1, deleting)
    try {
      expect(await look({ surname, stepId })).toEqual([stays])
    } finally {
      release.open()
      await holding
    }
    expect((await deleting).status).toBe(200)
    thinking.open()
    await bench.until(taskId, 'done')
    await expect.poll(whereIs).toEqual([])
  })
})

describe('what is about somebody while their record is deleted', () => {
  it.each(['de la misma tarea', 'de una que ha salido de ella'])(
    'is erased too from the step where it was being copied, %s',
    async (which) => {
      const { surname, gone } = await newPeople()
      const { taskId, stepId, thinking } = await halfWay(surname)
      const agentId = await newAgent()
      const to = await bench.inCompany(async (tx) => {
        const own = which === 'de la misma tarea'
        const inTask = own ? taskId : await addTask(tx, { parentTaskId: taskId })
        const id = await addStep(tx, { taskId: inTask, index: 90 })
        const turn = { stepId: id, agentId, model: 'prueba', output: null, pieces: [] }
        await compileContext(tx, turn)
        return { taskId: inTask, stepId: id }
      })
      const [copied, saved] = [door(), door()]
      const copying = bench.inCompany(async (tx) => {
        await tx.select().from(task).where(eq(task.id, to.taskId)).for('update')
        const pieces = (await readContext(tx, stepId))?.pieces ?? []
        copied.open()
        await saved.opened
        await addToContext(tx, to.stepId, pieces)
      })
      await copied.opened
      const deleting = remove(gone)
      await untilWaiting(bench.test, 1, deleting)
      saved.open()
      await copying
      expect((await deleting).status).toBe(200)
      expect((await contextOf(to.stepId)).pieces.length).toBeGreaterThan(2)
      expect((await marta.call('cancelTask', { params: { taskId } })).status).toBe(200)
      thinking.open()
      await expect.poll(whereIs).toEqual([])
    },
  )
})

describe('what was given to an agent', () => {
  const codeOf = async (run: Promise<unknown>) => {
    try {
      await run
      return 'nothing'
    } catch (error) {
      return (error as { cause?: { code?: string } }).cause?.code
    }
  }
  const forget = (orgId: string, personId: string) =>
    bench.test.database.withOrg(orgId, (tx) =>
      tx.execute(sql`SELECT app.forget_person(${personId})`),
    )

  it('is only erased for somebody who is not there any more, and only in their company', async () => {
    const { surname, gone } = await newPeople()
    const agentId = await newAgent()
    bench.model(({ kind, used }) => {
      if (kind === 'plan') return plansFor(agentId)
      if (kind !== 'work') return undefined
      return used.length === 0 ? uses('directory.find', { query: surname }) : finishes('Hecho.')
    })
    const taskId = await bench.ask('¿Quién lleva esto?')
    await bench.until(taskId, 'done')
    const { id } = await workOf(taskId)
    const before = await contextOf(id)

    expect(await codeOf(forget(bench.orgId, gone))).toBe('42501')
    const other = await app.company()
    expect(await codeOf(forget(other.orgId, gone))).toBe('nothing')
    const change = sql`UPDATE step_context_part SET part = part WHERE step_id = ${id}`
    expect(await codeOf(bench.inCompany((tx) => tx.execute(change)))).toBe('42501')
    expect(await contextOf(id)).toEqual(before)
    await removed(gone)
    expect(await whereIs()).toEqual([])
  })
})
