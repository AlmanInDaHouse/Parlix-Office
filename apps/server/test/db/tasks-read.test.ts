import { randomUUID } from 'node:crypto'
import { DOCUMENT_ORIGINAL_PATH, type TaskCard, withheldPart } from '@office/contracts/api'
import { brisaNorteDocuments } from '@office/testkit'
import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { mailPiece } from '../../src/modules/agents/context.ts'
import { compileContext, readContext } from '../../src/modules/agents/index.ts'
import { openTask } from '../../src/modules/work/open.ts'
import { task, taskDepartment } from '../../src/modules/work/tables.ts'
import { addAgent } from './agents.ts'
import { type AccountOptions, type Browser, openTestApp, type Result, type TestApp } from './app.ts'
import { finishes, openTaskBench, plansFor, type TaskBench, uses } from './task-bench.ts'
import { addStep, addTask, agentCalled, stepsOf } from './work.ts'

// Who can read a task, and how much of what its agents had in front (spec 203). By the routes, as people do.

let bench: TaskBench
let app: TestApp
beforeAll(async () => {
  bench = await openTaskBench()
  // What an agent writes is what people download.
  app = await openTestApp(bench.test, { storage: bench.storage })
})
afterEach(() => bench.model(() => undefined))
afterAll(async () => {
  await app?.close()
  await bench?.close()
})

const [support, marketing, systems, accounts] = [
  agentCalled('Agente de atención'),
  agentCalled('Agente de marketing'),
  agentCalled('Agente de IT'),
  agentCalled('Agente de administración'),
]
const [SUPPORT, SALES, IT] = [support, marketing, systems].map(
  ({ departmentId }) => departmentId ?? '',
) as [string, string, string]
const OFFICE = accounts.departmentId ?? ''
const documentCalled = (title: string) => {
  const found = brisaNorteDocuments.find((document) => document.title === title)
  if (!found) throw new Error(`No hay ningún «${title}»`)
  return found
}
const margins = documentCalled('Márgenes y descuentos autorizados')
const manners = documentCalled('Primera respuesta a un cliente')

/** What several tests look at and none changes. It waits, so it has to be done within one of them. */
function once<T>(make: () => Promise<T>) {
  let made: Promise<T> | undefined
  return () => {
    made ??= make()
    return made
  }
}

type Person = Awaited<ReturnType<TestApp['signedIn']>>
const person = (name: string, options: Parameters<TestApp['signedIn']>[0]) =>
  app.signedIn({ name, orgId: bench.orgId, ...options })
const actorOf = ({ userId, name }: Person) => ({ type: 'user' as const, id: userId, label: name })
/** By somebody who cannot go to the orchestrator: until spec 204 it only happens from a chat. */
const askedBy = (by: Person, request: string) =>
  bench.inCompany(async (tx) => {
    const fields = {
      request,
      trusted: true,
      dataUsed: [],
      origin: 'chat' as const,
      budgetUsd: 0.25,
    }
    return (await openTask(tx, { ...fields, requestedBy: actorOf(by) })).id
  })
const getTask = (browser: Browser, taskId: string) =>
  browser.call('getTask', { params: { taskId } })
async function idsOf(browser: Browser, query: Record<string, string | number> = {}) {
  const { data, status } = await browser.call('listTasks', { query: { view: 'all', ...query } })
  expect(status).toBe(200)
  return data.tasks.map(({ id }) => id)
}

/** What the agent had in front when it worked in it, as somebody gets to see it, and as it was. */
const contextOf = async (
  browser: Browser,
  taskId: string,
  agentId: string | null,
  kind: 'work' | 'review' = 'work',
) => {
  const steps = await stepsOf(bench.test.database, bench.orgId, taskId)
  const step = steps.find(
    (one) => one.kind === kind && (agentId === null || one.agentId === agentId),
  )
  const stepId = step?.id ?? ''
  const answer = await browser.call('getStepContext', { params: { taskId, stepId } })
  expect(answer.status).toBe(200)
  const given = await bench.inCompany((tx) => readContext(tx, stepId))
  return { ...answer.data, text: JSON.stringify(answer.data), given: given?.pieces ?? [] }
}

/** The guide case, without the mail: support looks at how to answer, and sales at what can be offered. */
const SALE = 'Prepara una oferta para climatizar un local de 60 m² con falso techo.'
function guideCase() {
  bench.model(({ kind, agent, used }) => {
    if (kind === 'plan') return plansFor(support.id, marketing.id)
    if (kind !== 'work') return undefined
    const isSale = agent === marketing.name
    const { id, title } = isSale ? margins : manners
    if (used.length === 0) return uses('documents.search', { query: title })
    if (used.length === 1) return uses('documents.read', { documentId: id, part: 1 })
    return finishes(isSale ? 'La oferta está lista.' : 'Ya sé cómo se le contesta.')
  })
}

describe('who can read a task', () => {
  /** The same sale twice, once for Marta and once for somebody who has nothing to do with either department. */
  const done = once(async () => {
    guideCase()
    const elena = await person('Elena Rivas', { role: 'employee', worksIn: IT })
    const taskId = await bench.ask(SALE)
    const byWhoAsked = await askedBy(elena, SALE)
    await bench.until(taskId, 'done')
    await bench.until(byWhoAsked, 'done')
    return { taskId, byWhoAsked, elena }
  })

  it.each([
    ['whoever runs one of its departments', { role: 'manager', manages: [SUPPORT] }],
    ['whoever runs the other one', { role: 'manager', manages: [SALES] }],
    ['whoever works in one of them', { role: 'employee', worksIn: SUPPORT }],
    ['whoever looks at how everything is done', { role: 'auditor' }],
  ] as [string, AccountOptions][])('%s reads it whole', async (_, who) => {
    const { taskId, byWhoAsked } = await done()
    const { browser } = await person('Alguien', who)
    const { status, data } = await getTask(browser, taskId)
    expect(status).toBe(200)
    expect(data).toMatchObject({
      task: { id: taskId, status: 'done', departmentIds: [SUPPORT, SALES] },
      request: { text: SALE, trusted: true },
      result: expect.stringContaining('La oferta está lista.'),
    })
    expect(await idsOf(browser)).toEqual(expect.arrayContaining([taskId, byWhoAsked]))
  })

  it.each([
    ['runs another department', { role: 'manager', manages: [IT] }],
    ['works in another one', { role: 'employee', worksIn: IT }],
    ['works in none', { role: 'employee', worksIn: null }],
  ] as [string, AccountOptions][])(
    'whoever %s does not get to know that there is one',
    async (_, who) => {
      const { taskId } = await done()
      const { browser } = await person('Alguien', who)
      const invented = await getTask(browser, randomUUID())
      const { status, error } = await getTask(browser, taskId)
      expect([status, error]).toEqual([404, invented.error])
      expect(await idsOf(browser)).toEqual([])
      const [step] = await stepsOf(bench.test.database, bench.orgId, taskId)
      const context = await browser.call('getStepContext', {
        params: { taskId, stepId: step?.id ?? '' },
      })
      expect([context.status, context.error]).toEqual([404, invented.error])
    },
  )

  it('whoever asked for it does, wherever they work, and only that one', async () => {
    const { taskId, byWhoAsked, elena } = await done()
    expect((await getTask(elena.browser, byWhoAsked)).data.task.requestedBy.id).toBe(elena.userId)
    expect((await getTask(elena.browser, taskId)).status).toBe(404)
    expect(await idsOf(elena.browser)).toEqual([byWhoAsked])
  })

  it('and also what has come out of it, but whoever is asked by an agent with their id does not', async () => {
    const { byWhoAsked, elena } = await done()
    const [mine, notMine] = await bench.inCompany(async (tx) => [
      await addTask(tx, { parentTaskId: byWhoAsked }),
      await addTask(tx, { requestedBy: { type: 'agent', id: elena.userId, label: 'Otro' } }),
    ])
    expect((await getTask(elena.browser, mine ?? '')).status).toBe(200)
    expect((await getTask(elena.browser, notMine ?? '')).status).toBe(404)
    expect((await idsOf(elena.browser)).toSorted()).toEqual([byWhoAsked, mine].toSorted())
  })

  it('and does not get to know that something has come out of it that they cannot read', async () => {
    const { taskId } = await done()
    const daughter = await bench.inCompany(async (tx) => {
      const id = await addTask(tx, { parentTaskId: taskId })
      await tx.insert(taskDepartment).values({ taskId: id, departmentId: OFFICE })
      return id
    })
    const nuria = await person('Nuria Campos', { role: 'manager', manages: [SUPPORT] })
    const omar = await person('Omar Haddad', { role: 'manager', manages: [SUPPORT, OFFICE] })
    const childrenFor = async ({ browser }: Person) =>
      (await getTask(browser, taskId)).data.children
    // What it is called and how it goes, without having to ask for each one.
    const theirs = {
      id: daughter,
      title: expect.any(String),
      status: 'queued',
      departmentIds: [OFFICE],
    }
    expect([await childrenFor(nuria), await childrenFor(omar)]).toEqual([[], [theirs]])
  })

  it('and so does whoever has it in their hands', async () => {
    const omar = await person('Omar Haddad', { role: 'employee', worksIn: IT })
    const { personId } = omar
    const [his, hers] = await bench.inCompany(async (tx) => [
      await addTask(tx, { assignee: { type: 'person', id: personId ?? '', label: 'Omar' } }),
      // The same id, but of something that is not a person.
      await addTask(tx, { assignee: { type: 'agent', id: personId ?? '', label: 'Omar' } }),
    ])
    expect((await getTask(omar.browser, his ?? '')).status).toBe(200)
    expect((await getTask(omar.browser, hers ?? '')).status).toBe(404)
    expect(await idsOf(omar.browser)).toEqual([his])
  })
})

describe('what comes out of a task', () => {
  const prices = documentCalled('Tarifa 2027 de equipos e instalación')
  /** An offer for somebody of another department, by an agent that has also read something before. */
  async function offerFor(by: Person, read: { id: string } = prices) {
    bench.model(({ kind, used }) => {
      if (kind === 'plan') return plansFor(marketing.id)
      if (kind !== 'work') return undefined
      if (used.length === 0) return uses('documents.read', { documentId: read.id, part: 1 })
      if (used.length > 1) return finishes('La oferta está lista.')
      const line = { concept: 'Split de pared 2,5 kW', quantity: 1, unit: 'ud', unitPriceEur: 620 }
      return uses('offers.prepare', {
        title: 'Climatización para Elena',
        client: { name: 'Elena', company: null },
        lines: [{ ...line, documentId: prices.id }],
        conditions: [],
        assumptions: [],
      })
    })
    const taskId = await askedBy(by, SALE)
    const { documents } = await bench.until(taskId, 'done')
    expect(documents).toHaveLength(1)
    return { taskId, documentId: documents[0]?.id ?? '' }
  }
  const opens = async ({ browser }: Person, documentId: string) =>
    (await browser.call('getDocument', { params: { documentId } })).status
  const papersFor = async ({ browser }: Person, taskId: string) =>
    (await getTask(browser, taskId)).data.documents
  const downloads = async ({ browser }: Person, documentId: string) =>
    (
      await browser.raw(
        'GET',
        await browser.addressOf(DOCUMENT_ORIGINAL_PATH.replace('{documentId}', documentId)),
      )
    ).status

  it('is for whoever asked for it, wherever they work, and for nobody else there', async () => {
    const elena = await person('Elena Rivas', { role: 'employee', worksIn: IT })
    const colleague = await person('Omar Haddad', { role: 'manager', manages: [IT] })
    const { taskId, documentId } = await offerFor(elena)
    const title = 'Climatización para Elena'
    expect(await papersFor(elena, taskId)).toEqual([{ id: documentId, title, departmentId: SALES }])
    expect([await opens(elena, documentId), await downloads(elena, documentId)]).toEqual([200, 200])
    expect([await opens(colleague, documentId), await downloads(colleague, documentId)]).toEqual([
      404, 404,
    ])
    // Not what the agent took it from, nor is it theirs to change.
    expect(await opens(elena, prices.id)).toBe(404)
    const { status } = await elena.browser.call('deleteDocument', { params: { documentId } })
    expect(status).toBeGreaterThanOrEqual(400)
    expect(await opens(elena, documentId)).toBe(200)
  })

  it('is not for whoever can only read the task, nor does any of it tell them what it is called', async () => {
    const elena = await person('Elena Rivas', { role: 'employee', worksIn: IT })
    const { taskId, documentId } = await offerFor(elena)
    await bench.inCompany((tx) =>
      tx.insert(taskDepartment).values({ taskId, departmentId: SUPPORT }),
    )
    const nuria = await person('Nuria Campos', { role: 'manager', manages: [SUPPORT] })
    // They read all of the task, so it is not for that that they cannot open it.
    expect((await getTask(nuria.browser, taskId)).data.result).toContain('La oferta está lista.')
    const paper = { id: documentId, title: null, departmentId: SALES }
    expect(await papersFor(nuria, taskId)).toEqual([paper])
    expect([await opens(nuria, documentId), await downloads(nuria, documentId)]).toEqual([404, 404])

    const title = 'Climatización para Elena'
    // Whoever reviews it is given all of it.
    const knew = async ({ browser }: Person) =>
      (await contextOf(browser, taskId, null, 'review')).text.includes(title)
    expect([await knew(elena), await knew(nuria)]).toEqual([true, false])
  })

  it('is not among the documents of whoever asked for it: it is in their task', async () => {
    const elena = await person('Elena Rivas', { role: 'employee', worksIn: IT })
    const { documentId } = await offerFor(elena)
    const listed = async (query: Record<string, string>) =>
      (await elena.browser.call('listDocuments', { query })).data.documents.map(({ id }) => id)
    expect(await listed({})).not.toContain(documentId)
    expect(await listed({ kind: 'offer', q: 'climatización' })).not.toContain(documentId)
  })

  it('also when another task that came out of theirs has done it', async () => {
    const elena = await person('Elena Rivas', { role: 'employee', worksIn: IT })
    const { taskId } = await offerFor(elena)
    const { documentId } = await offerFor(await person('Otra', { role: 'employee', worksIn: IT }))
    expect(await opens(elena, documentId)).toBe(404)
    const daughter = await bench.inCompany((tx) => addTask(tx, { parentTaskId: taskId }))
    const admin = await bench.test.connect('admin')
    await admin.query('UPDATE document SET task_id = $1 WHERE id = $2', [daughter, documentId])
    expect(await opens(elena, documentId)).toBe(200)
  })

  it('says which document each price is in, to whoever can open it', async () => {
    const elena = await person('Elena Rivas', { role: 'employee', worksIn: IT })
    const seller = await person('Nuria Campos', { role: 'manager', manages: [SALES] })
    const { documentId } = await offerFor(elena)
    const sourcesFor = async ({ browser }: Person) =>
      (await browser.call('getDocument', { params: { documentId } })).data.sources
    expect(await sourcesFor(seller)).toEqual([{ id: prices.id, title: prices.title }])
    expect(await sourcesFor(elena)).toEqual([])
  })

  it('but not if its agent had something sensitive in front', async () => {
    const elena = await person('Elena Rivas', { role: 'employee', worksIn: IT })
    const seller = await person('Nuria Campos', { role: 'manager', manages: [SALES] })
    const { taskId, documentId } = await offerFor(elena, margins)
    // They know that there is one, because it is what they asked for, and whom to go to. Not what it is called.
    const paper = { id: documentId, title: null, departmentId: SALES }
    expect(await papersFor(elena, taskId)).toEqual([paper])
    expect(await papersFor(seller, taskId)).toEqual([
      { ...paper, title: 'Climatización para Elena' },
    ])
    expect([await opens(elena, documentId), await downloads(elena, documentId)]).toEqual([404, 404])
    expect(await opens(seller, documentId)).toBe(200)
  })
})

describe('what an agent knew when it did it', () => {
  const SECRET = /Márgenes y descuentos|31 %|12 %, solo Dirección/

  it('is told word for word to whoever could open all of it by themselves', async () => {
    guideCase()
    const taskId = await bench.ask(SALE)
    await bench.until(taskId, 'done')
    const marta = await person('Marta Quiroga', { role: 'owner' })
    const { parts, given, text, ...rest } = await contextOf(marta.browser, taskId, marketing.id)
    expect(text).toMatch(SECRET)
    expect(parts).toEqual(given.map(({ part }) => ({ part, withheld: false })))
    expect(rest).toMatchObject({
      agentName: marketing.name,
      model: 'simulado-worker',
      tools: expect.arrayContaining(['documents.read', 'work.finish']),
    })
    // Its own agent, its own documents and what everybody has: nothing is kept from whoever works there.
    const carla = await person('Carla Ferrer', { role: 'employee', worksIn: SALES })
    const hers = await contextOf(carla.browser, taskId, marketing.id)
    expect(hers.text).toMatch(SECRET)
    expect(hers.parts.map(({ part }) => part.title)).toContain(marketing.name)
  })

  it.each(['Marta', 'Sofía'])(
    'does not open to Sofía what is only for sales, when it was %s who asked',
    async (who) => {
      guideCase()
      const sofia = await person('Sofía Lemos', { role: 'employee', worksIn: SUPPORT })
      const taskId = who === 'Marta' ? await bench.ask(SALE) : await askedBy(sofia, SALE)
      await bench.until(taskId, 'done')
      expect((await getTask(sofia.browser, taskId)).status).toBe(200)

      const sale = await contextOf(sofia.browser, taskId, marketing.id)
      expect(sale.text).not.toMatch(SECRET)
      expect(sale.text).not.toContain(margins.id)
      // It is not hidden that there was something there, nor what kind of thing.
      expect(sale.parts).toHaveLength(sale.given.length)
      const kept = sale.parts.filter(({ withheld }) => withheld)
      expect(kept.filter(({ part }) => part.kind === 'tool_result')).toHaveLength(2)
      for (const { part } of kept) expect(withheldPart(part)).toEqual({ part, withheld: true })
      // How an agent of another department is set up is not for her either.
      expect(sale.text).not.toContain(marketing.instructions)

      // What the one of her own department had, she sees.
      const own = await contextOf(sofia.browser, taskId, support.id)
      expect(own.text).toContain('Se contesta el mismo día')
      expect(own.text).toContain(support.instructions)
    },
  )

  it('does not open what reached somebody by what an earlier step left done', async () => {
    // Sales goes first, and what it had in front comes behind what it left to support.
    bench.model(({ kind, agent, used }) => {
      if (kind === 'plan') return plansFor(marketing.id, support.id)
      if (kind !== 'work') return undefined
      if (agent === marketing.name && used.length === 0) {
        return uses('documents.read', { documentId: margins.id, part: 1 })
      }
      return finishes(agent === marketing.name ? 'Se puede bajar un poco.' : 'Contestado.')
    })
    const taskId = await bench.ask(SALE)
    await bench.until(taskId, 'done')
    const sofia = await person('Sofía Lemos', { role: 'employee', worksIn: SUPPORT })
    const { parts, text } = await contextOf(sofia.browser, taskId, support.id)
    expect(parts.filter(({ part }) => part.kind === 'previous')).toMatchObject([{ withheld: true }])
    expect(text).not.toContain('Se puede bajar un poco.')
  })

  it('does not open what came out of another task that they cannot read', async () => {
    let mother = ''
    bench.model(({ kind, used, parts, taskId }) => {
      const isBack = parts.some((part) => part.kind === 'previous')
      if (kind === 'plan') {
        if (taskId !== mother) return plansFor(systems.id)
        return plansFor(support.id)
      }
      if (kind !== 'work') return undefined
      if (taskId !== mother) return finishes('Falla el servidor de copias.')
      return used.length === 0 && !isBack
        ? uses('work.request', { text: 'Mira qué equipo falla.' })
        : finishes('Contestado.')
    })
    mother = await bench.ask(SALE)
    const { steps, children } = await bench.until(mother, 'done')
    const sofia = await person('Sofía Lemos', { role: 'employee', worksIn: SUPPORT })
    expect((await getTask(sofia.browser, children[0]?.id ?? '')).status).toBe(404)
    const stepId = steps.findLast(({ kind }) => kind === 'work')?.id ?? ''
    const read = async (browser: Browser) => {
      const answer = await browser.call('getStepContext', { params: { taskId: mother, stepId } })
      expect(answer.status).toBe(200)
      return JSON.stringify(answer.data.parts)
    }
    expect(await read(sofia.browser)).toContain('Contestado.')
    expect(await read(sofia.browser)).not.toContain('Falla el servidor de copias.')
    const marta = await person('Marta Quiroga', { role: 'owner' })
    expect(await read(marta.browser)).toContain('Falla el servidor de copias.')
  })

  it('does not open a mail, nor what came out of reading it, until somebody says who can read them', async () => {
    const from = { name: 'Rosalía Ibáñez', email: 'rosalia@cliente.example' }
    const mail = mailPiece({ threadId: randomUUID(), from, subject: 'Presupuesto', text: 'Hola.' })
    const reading = { ...mail, part: { ...mail.part, kind: 'reading' as const } }
    const taskId = await bench.inCompany(async (tx) => {
      const id = await addTask(tx)
      await tx.insert(taskDepartment).values({ taskId: id, departmentId: SUPPORT })
      const step = { taskId: id, agentId: support.id, kind: 'work' as const }
      const stepId = await addStep(tx, step)
      await compileContext(tx, {
        stepId,
        agentId: support.id,
        model: 'prueba',
        // The only kind of turn that can have one in front.
        output: 'mail_reading',
        // Also when whoever brought it forgot to say where it came from.
        pieces: [mail, reading].flatMap((piece) => [piece, { ...piece, dataUsed: [] }]),
      })
      return id
    })
    const nuria = await person('Nuria Campos', { role: 'manager', manages: [SUPPORT] })
    const { parts, text } = await contextOf(nuria.browser, taskId, support.id)
    const kept = parts.filter(({ part: { kind } }) => kind === 'mail' || kind === 'reading')
    expect(kept.map(({ withheld }) => withheld)).toEqual([true, true, true, true])
    expect(text).not.toMatch(/Rosalía|rosalia|Hola/)
  })

  it('does not tell whoever sees some of the agents how the rest are set up', async () => {
    const taskId = await askedBy(await person('Quien pide', { role: 'employee' }), SALE)
    await bench.until(taskId, 'done')
    const [plan] = await stepsOf(bench.test.database, bench.orgId, taskId)
    const read = async (browser: Browser) =>
      browser.call('getStepContext', { params: { taskId, stepId: plan?.id ?? '' } })
    const laura = await person('Laura Benítez', { role: 'manager', manages: [SALES] })
    const { data } = await read(laura.browser)
    const list = data.parts.find(({ part }) => part.kind === 'agents')
    expect(list?.withheld).toBe(true)
    expect(JSON.stringify(data)).not.toContain(accounts.instructions)
    const auditor = await person('Quien audita', { role: 'auditor' })
    expect(JSON.stringify((await read(auditor.browser)).data)).toContain(accounts.name)
  })

  it('is kept when what it came from is no longer there, except from whoever reads everything', async () => {
    bench.model(({ kind, used }) => {
      if (kind === 'plan') return plansFor(support.id)
      if (kind !== 'work') return undefined
      return used.length === 0
        ? uses('documents.read', { documentId: old.id, part: 1 })
        : finishes('Leído.')
    })
    const marta = await person('Marta Quiroga', { role: 'owner' })
    const { data: old } = await marta.browser.call('uploadDocument', {
      body: {
        title: 'Papel viejo',
        departmentId: SUPPORT,
        sensitivity: 'internal',
        trusted: true,
        fileName: 'viejo.txt',
        format: 'text/plain',
        contentBase64: Buffer.from('Lo que decía el papel viejo.').toString('base64'),
      },
    })
    const taskId = await bench.ask(SALE)
    await bench.until(taskId, 'done')
    const sofia = await person('Sofía Lemos', { role: 'employee', worksIn: SUPPORT })
    const SAYS = 'Lo que decía el papel viejo.'
    expect((await contextOf(sofia.browser, taskId, support.id)).text).toContain(SAYS)
    await marta.browser.call('deleteDocument', { params: { documentId: old.id } })
    expect((await contextOf(sofia.browser, taskId, support.id)).text).not.toContain(SAYS)
    expect((await contextOf(marta.browser, taskId, support.id)).text).toContain(SAYS)
  })

  it('says whom it looked up, as anybody can in the records, until one of them is deleted', async () => {
    const [zoraida, yolanda] = [
      await person('Zoraida Quintana', { role: 'employee', worksIn: IT }),
      await person('Yolanda Quintana', { role: 'employee', worksIn: SUPPORT }),
    ]
    const agentId = await bench.inCompany((tx) =>
      addAgent(tx, {
        name: 'Agente que pregunta',
        departmentId: SUPPORT,
        tools: ['directory.find'],
      }),
    )
    bench.model(({ kind, used }) => {
      if (kind === 'plan') return plansFor(agentId)
      if (kind !== 'work') return undefined
      return used.length === 0
        ? uses('directory.find', { query: 'Quintana' })
        : finishes('Lo llevan entre las dos.')
    })
    const marta = await person('Marta Quiroga', { role: 'owner' })
    const taskId = await bench.ask(SALE)
    const { task } = await bench.until(taskId, 'done')
    const [answered] = bench.turnsOf(taskId, 'work').at(-1)?.used ?? []
    expect(JSON.stringify(answered)).toContain('Zoraida Quintana')

    // Each of them gets to know, and what it was for only if they can read it.
    const lookupsOf = async ({ browser }: Person) =>
      (await browser.call('getMyRecord')).data.lookups.map(({ agentName, taskTitle }) => [
        agentName,
        taskTitle,
      ])
    expect(await lookupsOf(zoraida)).toEqual([['Agente que pregunta', null]])
    expect(await lookupsOf(yolanda)).toEqual([['Agente que pregunta', task.title]])

    const seenBy = async ({ browser }: Person) =>
      (await contextOf(browser, taskId, agentId)).text.includes('Zoraida Quintana')
    expect([await seenBy(yolanda), await seenBy(marta)]).toEqual([true, true])
    const params = { personId: zoraida.personId ?? '' }
    expect((await marta.browser.call('deletePerson', { params })).status).toBe(200)
    // Nobody can open the record of somebody who is not there any more, whoever they are.
    expect([await seenBy(yolanda), await seenBy(marta)]).toEqual([false, false])
  })

  it('is only of its own task, and only of a step that was given something', async () => {
    const marta = await person('Marta Quiroga', { role: 'owner' })
    const [one, other] = [await bench.ask(SALE), await bench.ask(SALE)]
    await bench.until(one, 'done')
    await bench.until(other, 'done')
    const steps = await stepsOf(bench.test.database, bench.orgId, one)
    const read = async (taskId: string, kind: string) =>
      marta.browser.call('getStepContext', {
        params: { taskId, stepId: steps.find((step) => step.kind === kind)?.id ?? '' },
      })
    expect((await read(one, 'plan')).status).toBe(200)
    for (const answer of [await read(other, 'plan'), await read(one, 'close')]) {
      expect([answer.status, answer.error?.code]).toEqual([404, 'not_found'])
    }
    const { data } = await getTask(marta.browser, one)
    const has = (kind: string) => data.steps.find((step) => step.kind === kind)?.hasContext
    expect([has('plan'), has('work'), has('close')]).toEqual([true, true, false])
  })
})

describe('the list of tasks', () => {
  let browser: Browser
  let mine: string[]
  /** Nobody else's: to see them and only them, whatever the other tests have left. */
  beforeAll(async () => {
    const olga = await person('Olga', { role: 'employee' })
    browser = olga.browser
    mine = await bench.inCompany(async (tx) => {
      const ids: string[] = []
      // A millionth of a second apart: less than what a date of JavaScript can tell.
      for (let i = 0; i < 7; i++) {
        const id = await addTask(tx, { requestedBy: actorOf(olga), title: `Tarea ${i}` })
        const at = sql`'2027-01-01 10:00:00.123456Z'::timestamptz + ${i >> 1} * interval '1 microsecond'`
        await tx.update(task).set({ updatedAt: at }).where(eq(task.id, id))
        ids.push(id)
      }
      return ids
    })
  })

  it('goes from the one that changed last, page by page, without missing or repeating any', async () => {
    const seen: TaskCard[] = []
    let cursor: string | null = null
    do {
      const { data }: Result<{ tasks: TaskCard[]; nextCursor: string | null }> = await browser.call(
        'listTasks',
        {
          query: cursor ? { limit: 2, cursor } : { limit: 2 },
        },
      )
      expect(data.tasks.length).toBeLessThanOrEqual(2)
      seen.push(...data.tasks)
      cursor = data.nextCursor
    } while (cursor && seen.length < 20)
    expect(seen).toHaveLength(7)
    expect(new Set(seen.map(({ id }) => id))).toEqual(new Set(mine))
    const turn = seen.map(({ id }) => mine.indexOf(id) >> 1)
    expect(turn).toEqual(turn.toSorted((one, other) => other - one))
  })

  it('does not take a page that it has not given', async () => {
    for (const cursor of ['1', `1_${'x'.repeat(36)}`, `99999999999999999999_${mine[0]}`, "';--"]) {
      const { status, error } = await browser.call('listTasks', { query: { cursor } })
      expect([status, error?.code], cursor).toEqual([400, 'invalid'])
    }
  })

  it('gives only the ones that are asked for', async () => {
    const [working, stuck, closed, ...others] = mine as [string, string, string, ...string[]]
    await bench.inCompany(async (tx) => {
      const put = (id: string, fields: Partial<typeof task.$inferInsert>) =>
        tx.update(task).set(fields).where(eq(task.id, id))
      await put(working, { status: 'working' })
      await put(stuck, { status: 'stuck' })
      await put(closed, { status: 'done', closedAt: new Date() })
      await tx.insert(taskDepartment).values({ taskId: stuck, departmentId: SALES })
      await addStep(tx, { taskId: closed, agentId: marketing.id })
      await addStep(tx, { taskId: closed, agentId: marketing.id, index: 1 })
    })
    const ask = async (query: Record<string, string>) => {
      const { data } = await browser.call('listTasks', { query })
      return data.tasks.map(({ id }) => id).toSorted()
    }
    expect(await ask({})).toEqual([working, stuck, ...others].toSorted())
    expect(await ask({ view: 'closed' })).toEqual([closed])
    expect(await ask({ view: 'all' })).toEqual(mine.toSorted())
    expect(await ask({ status: 'stuck' })).toEqual([stuck])
    expect(await ask({ departmentId: SALES })).toEqual([stuck])
    expect(await ask({ view: 'all', agentId: marketing.id })).toEqual([closed])
    // What does not exist is not an error: nothing is of it.
    expect(await ask({ departmentId: 'nada' })).toEqual([])
    expect(await ask({ agentId: randomUUID() })).toEqual([])
  })

  it('says through which departments each one has gone, in order', async () => {
    const id = await bench.inCompany(async (tx) => {
      const taskId = await addTask(tx, { title: 'Con dos' })
      for (const departmentId of [SALES, SUPPORT]) {
        await tx.insert(taskDepartment).values({ taskId, departmentId })
      }
      return taskId
    })
    const marta = await person('Marta Quiroga', { role: 'owner' })
    const { data } = await marta.browser.call('listTasks', { query: { departmentId: SALES } })
    expect(data.tasks.find((card) => card.id === id)?.departmentIds).toEqual([SALES, SUPPORT])
  })
})
