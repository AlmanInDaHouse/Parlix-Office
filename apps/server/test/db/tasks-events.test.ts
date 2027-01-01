import { withoutDetails } from '@office/contracts'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { recordEvent } from '../../src/events/index.ts'
import { openTask } from '../../src/modules/work/open.ts'
import { addAgent, lastChange } from './agents.ts'
import { type AccountOptions, type Browser, listen, openTestApp, type TestApp } from './app.ts'
import { eventsIn } from './events.ts'
import { finishes, openTaskBench, plansFor, type TaskBench } from './task-bench.ts'
import { addTask, agentCalled, eventsOf } from './work.ts'

// Who reads the events of a task (spec 203): the same people who can read the task, and nobody else. By the
// routes, as it gets to them.

let bench: TaskBench
let app: TestApp
beforeAll(async () => {
  bench = await openTaskBench()
  app = await openTestApp(bench.test)
})
afterEach(() => bench.model(() => undefined))
afterAll(async () => {
  await app?.close()
  await bench?.close()
})

const [support, marketing, systems] = [
  agentCalled('Agente de atención'),
  agentCalled('Agente de marketing'),
  agentCalled('Agente de IT'),
]
const [SUPPORT, SALES, IT] = [support, marketing, systems].map(
  ({ departmentId }) => departmentId ?? '',
) as [string, string, string]
const SALE = 'Prepara una oferta para climatizar un local de 60 m² con falso techo.'

type Person = Awaited<ReturnType<TestApp['signedIn']>>
const person = (name: string, options: AccountOptions) =>
  app.signedIn({ name, orgId: bench.orgId, ...options })
const askedBy = ({ userId, name }: Person) =>
  bench.inCompany(async (tx) => {
    const requestedBy = { type: 'user' as const, id: userId, label: name }
    const fields = { request: SALE, trusted: true, dataUsed: [], origin: 'chat' as const }
    return (await openTask(tx, { ...fields, budgetUsd: 0.25, requestedBy })).id
  })
async function historyOf(browser: Browser) {
  const all: Awaited<ReturnType<typeof page>> = []
  const page = async (after: number) =>
    (await browser.call('listEvents', { query: { after, limit: 500 } })).data.events
  for (;;) {
    const more = await page(all.at(-1)?.seq ?? 0)
    if (more.length === 0) return all
    all.push(...more)
  }
}
/** The events of a task as they were written. How an agent is goes by its department, and it is not here. */
const writtenOf = async (taskId: string) =>
  (await eventsOf(bench.test.database, bench.orgId)).filter(
    (event) => event.taskId === taskId && event.type !== 'agent.state',
  )
/** What somebody gets of them: all of it, or only that something has happened. */
async function getsOf(browser: Browser, taskId: string) {
  const written = await writtenOf(taskId)
  expect(written.length).toBeGreaterThan(0)
  const numbers = new Set(written.map(({ seq }) => seq))
  const got = (await historyOf(browser)).filter(({ seq }) => numbers.has(seq))
  const said = JSON.stringify(got)
  if (said === JSON.stringify(written)) return 'whole'
  expect(got).toEqual(written.map(withoutDetails))
  return 'cut'
}
/** One turn of each of these, one behind the other. */
const doneBy = (...agentIds: string[]) =>
  bench.model(({ kind }) => {
    if (kind === 'plan') return plansFor(...agentIds)
    return kind === 'work' ? finishes('Hecho.') : undefined
  })

it('are whole for whoever can read it, and for the rest only say that something has happened', async () => {
  doneBy(support.id, marketing.id)
  const elena = await person('Elena Rivas', { role: 'employee', worksIn: IT })
  const [byOther, byElena] = [await bench.ask(SALE), await askedBy(elena)]
  await bench.until(byOther, 'done')
  await bench.until(byElena, 'done')
  const readers: [string, Person, string, string][] = [
    ['Nuria', await person('Nuria', { role: 'manager', manages: [SUPPORT] }), 'whole', 'whole'],
    ['Laura', await person('Laura', { role: 'employee', worksIn: SALES }), 'whole', 'whole'],
    ['quien audita', await person('Irene', { role: 'auditor' }), 'whole', 'whole'],
    ['quien lleva IT', await person('Omar', { role: 'manager', manages: [IT] }), 'cut', 'cut'],
    ['sin ficha', await person('Sin ficha', { role: 'employee' }), 'cut', 'cut'],
    // She is of another department, and only reads the one that she asked for.
    ['Elena', elena, 'cut', 'whole'],
  ]
  for (const [who, { browser }, ofOther, ofElena] of readers) {
    expect([who, await getsOf(browser, byOther), await getsOf(browser, byElena)]).toEqual([
      who,
      ofOther,
      ofElena,
    ])
  }
})

it('come whole through the live channel too, from the very first one', async () => {
  doneBy(support.id)
  const elena = await person('Elena Rivas', { role: 'employee', worksIn: IT })
  const omar = await person('Omar Haddad', { role: 'employee', worksIn: IT })
  const [hers, his] = [await listen(elena.browser), await listen(omar.browser)]
  const taskId = await askedBy(elena)
  await bench.until(taskId, 'done')
  const written = await writtenOf(taskId)
  const last = written.at(-1)?.seq ?? 0
  const ofIt = (text: string) =>
    eventsIn(text).filter(({ seq }) => written.some((event) => event.seq === seq))
  for (const stream of [hers, his]) {
    await expect.poll(() => ofIt(stream.text()).at(-1)?.seq).toBe(last)
    await stream.close()
  }
  expect(ofIt(hers.text())).toEqual(written)
  expect(ofIt(his.text())).toEqual(written.map(withoutDetails))
})

it('stay with the departments of the task when the agent that did it moves to another one', async () => {
  const agentId = await bench.inCompany((tx) =>
    addAgent(tx, { name: 'Agente que se muda', departmentId: SALES }),
  )
  doneBy(agentId)
  const taskId = await bench.ask(SALE)
  await bench.until(taskId, 'done')
  const omar = await person('Omar Haddad', { role: 'manager', manages: [IT] })
  const laura = await person('Laura Benítez', { role: 'manager', manages: [SALES] })
  const reads = async () => [
    await getsOf(laura.browser, taskId),
    await getsOf(omar.browser, taskId),
  ]
  expect(await reads()).toEqual(['whole', 'cut'])

  const marta = await person('Marta Quiroga', { role: 'owner' })
  const { status } = await marta.browser.call('updateAgent', {
    params: { agentId },
    body: {
      name: 'Agente que se muda',
      departmentId: IT,
      color: '#335577',
      instructions: '',
      tools: [],
      autonomy: null,
      perTaskUsd: null,
      perDayUsd: null,
      basedOn: await bench.inCompany((tx) => lastChange(tx, agentId)),
    },
  })
  expect(status).toBe(200)
  expect(await reads()).toEqual(['whole', 'cut'])
})

it('are whole for whoever the task has been given to, of whatever department', async () => {
  const elena = await person('Elena Rivas', { role: 'employee', worksIn: IT })
  const omar = await person('Omar Haddad', { role: 'employee', worksIn: IT })
  const assignee = { type: 'person' as const, id: elena.personId ?? '', label: 'Elena Rivas' }
  // Until spec 303 nobody gives one to a person: it is put by hand.
  const taskId = await bench.inCompany(async (tx) => {
    const id = await addTask(tx, { assignee, title: 'Cerrar la venta' })
    await recordEvent(tx, {
      type: 'task.step',
      actor: { type: 'system', id: null, label: 'Prueba' },
      target: { type: 'person', id: assignee.id },
      taskId: id,
      data: {
        stepId: id,
        index: 0,
        kind: 'handoff',
        status: 'waiting',
        title: 'Cerrar la venta',
        summary: null,
        costUsd: 0,
      },
    })
    return id
  })
  expect(await getsOf(elena.browser, taskId)).toBe('whole')
  expect(await getsOf(omar.browser, taskId)).toBe('cut')
})
