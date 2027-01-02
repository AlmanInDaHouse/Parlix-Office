import {
  agentWithoutDetails,
  applyOfficeEvent,
  type OfficeEventDraft,
  withoutDetails,
} from '@office/contracts'
import type { AgentLive } from '@office/contracts/api'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { recordEvent } from '../../src/events/index.ts'
import { type AgentStateChange, setAgentState } from '../../src/modules/agents/index.ts'
import { agent as agents } from '../../src/modules/agents/tables.ts'
import { taskDepartment } from '../../src/modules/work/tables.ts'
import { addAgent } from './agents.ts'
import { listen, openTestApp, type TestApp } from './app.ts'
import { eventsIn, readUncut } from './events.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { type Browser, getPerson, updatePerson } from './people.ts'
import { addTask } from './work.ts'

let test: TestDatabase
let app: TestApp
beforeAll(async () => {
  test = await createTestDatabase()
  app = await openTestApp(test)
})
afterAll(async () => {
  await app?.close()
  await test?.destroy()
})

const system = { type: 'system' as const, id: null, label: 'Prueba' }

/** A company with an agent in each department, besides the orchestrator, that is in none. */
async function openCompany() {
  const company = await app.company()
  const { orgId, sales, support } = company
  const inCompany = <T>(fn: Parameters<typeof test.database.withOrg<T>>[1]) =>
    test.database.withOrg(orgId, fn)
  const [seller, helper, boss] = await inCompany(async (tx) => {
    const [found] = await tx.select().from(agents).where(eq(agents.orchestrator, true))
    return [
      await addAgent(tx, { name: 'Agente de ventas', departmentId: sales }),
      await addAgent(tx, { name: 'Agente de soporte', departmentId: support }),
      found?.id ?? (await addAgent(tx, { name: 'Orquestador' })),
    ] as const
  })
  const record = (event: OfficeEventDraft) => inCompany((tx) => recordEvent(tx, event))
  const set = (agentId: string, change: Partial<AgentStateChange> = {}) =>
    inCompany((tx) => setAgentState(tx, { agentId, state: 'working', actor: system, ...change }))
  /** One that has gone through these departments. */
  const taskIn = (...departmentIds: string[]) =>
    inCompany(async (tx) => {
      const taskId = await addTask(tx)
      const rows = departmentIds.map((departmentId) => ({ taskId, departmentId }))
      if (rows.length > 0) await tx.insert(taskDepartment).values(rows)
      return taskId
    })
  return { ...company, inCompany, seller, helper, boss, record, set, taskIn }
}

const historyOf = async (browser: Browser, after = 0) =>
  (await browser.call('listEvents', { query: { after, limit: 500 } })).data.events
const snapshotOf = async (browser: Browser) => (await browser.call('getSnapshot')).data

/** One of each type, about the work of an agent, with a word in everything that can be read. */
const everyEventOf = (agentId: string, taskId: string, word: string): OfficeEventDraft[] => {
  const agent = { type: 'agent' as const, id: agentId, label: 'Un agente' }
  const target = { type: 'agent' as const, id: agentId }
  const common = { actor: agent, taskId }
  const client = { type: 'external' as const, id: `cliente-${word}`, label: `Cliente ${word}` }
  const laura = { type: 'person' as const, id: `laura-${word}`, label: `Laura ${word}` }
  return [
    {
      ...common,
      type: 'task.created',
      actor: client,
      target,
      data: { title: `Oferta ${word}`, origin: 'mail', budgetUsd: 1 },
    },
    {
      ...common,
      type: 'task.step',
      target: { type: 'person', id: laura.id },
      data: {
        stepId: `paso-${word}`,
        index: 3,
        kind: 'handoff',
        status: 'waiting',
        title: `Paso ${word}`,
        summary: `Resumen ${word}`,
        costUsd: 0.2,
      },
    },
    {
      ...common,
      type: 'handoff.requested',
      actor: system,
      target: { type: 'person', id: 'laura' },
      data: {
        handoffId: `traspaso-${word}`,
        fromAgentId: agentId,
        summary: `Traspaso ${word}`,
        dueAt: '2027-01-02T10:00:00.000Z',
      },
    },
    {
      ...common,
      type: 'handoff.resolved',
      actor: laura,
      target,
      data: { handoffId: `traspaso-${word}`, outcome: 'returned', note: `Nota ${word}` },
    },
    {
      ...common,
      type: 'approval.requested',
      target,
      data: {
        approvalId: `permiso-${word}`,
        tool: 'mail.send',
        effect: 'external',
        reason: `Motivo ${word}`,
        expiresAt: null,
      },
    },
    {
      ...common,
      type: 'approval.resolved',
      actor: laura,
      target,
      data: { approvalId: `permiso-${word}`, decision: 'rejected', note: `Nota ${word}` },
    },
    {
      ...common,
      type: 'mail.received',
      actor: client,
      target,
      data: {
        threadId: `hilo-${word}`,
        messageId: `mensaje-${word}`,
        from: `${word}@cliente.example`,
        subject: `Asunto ${word}`,
      },
    },
    {
      ...common,
      type: 'mail.sent',
      target: null,
      data: {
        threadId: `hilo-${word}`,
        messageId: `mensaje-${word}`,
        to: `${word}@cliente.example`,
        subject: `Asunto ${word}`,
        approvalId: null,
      },
    },
    {
      ...common,
      type: 'mail.changed',
      actor: system,
      target,
      data: { outgoingId: `envio-${word}` },
    },
    {
      ...common,
      type: 'budget.stopped',
      target,
      data: { scope: 'task', limitUsd: 1, spentUsd: 1 },
    },
  ]
}

describe('somebody curious with the live channel open', () => {
  it('sees the office move, and reads only the work of their own department', async () => {
    const { sales, support, join, seller, helper, boss, record, set, taskIn } = await openCompany()
    const people = {
      ventas: await join('employee', { worksIn: sales }),
      soporte: await join('employee', { worksIn: support }),
    }
    const streams = {
      ventas: await listen(people.ventas.browser),
      soporte: await listen(people.soporte.browser),
    }
    const works = {
      ventas: { agentId: seller, taskId: await taskIn(sales), word: 'panaderia' },
      soporte: { agentId: helper, taskId: await taskIn(support), word: 'caldera' },
      nadie: { agentId: boss, taskId: await taskIn(), word: 'gerencia' },
    }
    for (const { agentId, taskId, word } of Object.values(works)) {
      await set(agentId, { detail: `Leyendo ${word}`, taskId })
      for (const event of everyEventOf(agentId, taskId, word)) await record(event)
    }

    for (const who of ['ventas', 'soporte'] as const) {
      const { browser } = people[who]
      const history = await historyOf(browser)
      const last = history.at(-1)?.seq ?? 0
      await expect.poll(() => eventsIn(streams[who].text()).at(-1)?.seq).toBe(last)
      await streams[who].close()
      const live = eventsIn(streams[who].text())
      const picture = await snapshotOf(browser)

      // Nothing is missing: the numbers go one after another, and each agent is where it is.
      expect(live).toHaveLength(3 + 3 * 10)
      expect(live).toEqual(history.filter(({ seq }) => seq >= (live[0]?.seq ?? 0)))
      expect(picture.agents.map(({ state }) => state)).toEqual(['working', 'working', 'working'])

      const seen = JSON.stringify([live, history, picture])
      for (const [whose, { word, taskId }] of Object.entries(works)) {
        for (const text of [word, taskId]) {
          if (whose === who) expect(seen, `${who} lee lo suyo`).toContain(text)
          else expect(seen, `${who} no lee lo de ${whose}`).not.toContain(text)
        }
      }
      // Word for word what the contract says, no more and no less.
      const mine = works[who].agentId
      const uncut = await test.database.withOrg(browser.company ?? '', (tx) => readUncut(tx))
      expect(history).toEqual(
        uncut.map((event) =>
          JSON.stringify(event).includes(mine) ? event : withoutDetails(event),
        ),
      )
    }
  })

  it('reads nothing at all when their account has no record', async () => {
    const { join, seller, set } = await openCompany()
    const { browser } = await join('employee')
    const stream = await listen(browser)
    await set(seller, { detail: 'secreto' })
    await expect.poll(() => eventsIn(stream.text())).toHaveLength(1)
    await stream.close()
    const seen = JSON.stringify([
      stream.text(),
      await historyOf(browser),
      await snapshotOf(browser),
    ])
    expect(seen).not.toContain('secreto')
  })
})

describe('whose work an event is about', () => {
  it('is told whole to who runs that department, and to who reads the whole company', async () => {
    const { owner, sales, support, join, seller, helper, set } = await openCompany()
    await set(seller, { detail: 'panaderia' })
    await set(helper, { detail: 'caldera' })
    const readers = {
      'quien lleva ventas': [await join('manager', { manages: [sales] }), true, false],
      'quien lleva los dos': [await join('manager', { manages: [sales, support] }), true, true],
      'quien lleva uno y trabaja en otro': [
        await join('manager', { manages: [support], worksIn: sales }),
        false,
        true,
      ],
      'quien audita': [await join('auditor'), true, true],
      'quien administra': [await join('admin'), true, true],
      'la dueña': [owner, true, true],
    } as const
    for (const [who, [{ browser }, readsSales, readsSupport]] of Object.entries(readers)) {
      const seen = JSON.stringify([await historyOf(browser), await snapshotOf(browser)])
      expect(seen.includes('panaderia'), `${who}, ventas`).toBe(readsSales)
      expect(seen.includes('caldera'), `${who}, soporte`).toBe(readsSupport)
    }
  })

  it('is of the departments that its task has gone through, and of the one that it is sent to', async () => {
    const { sales, support, join, seller, helper, record, taskIn } = await openCompany()
    const [mailTo, between, ofNobody, arrives] = [
      'para soporte',
      'entre los dos',
      'de nadie',
      'llega',
    ]
    await record({
      type: 'mail.received',
      actor: { type: 'external', id: null, label: 'Cliente' },
      target: { type: 'department', id: support },
      taskId: null,
      data: { threadId: 'h', messageId: 'm', from: 'cliente', subject: mailTo },
    })
    await record({
      type: 'handoff.requested',
      actor: system,
      target: { type: 'agent', id: helper },
      taskId: await taskIn(sales, support),
      data: { handoffId: 'h', fromAgentId: seller, summary: between, dueAt: null },
    })
    // Whose agents are in it does not count: only the task says whose it is.
    await record({
      type: 'handoff.requested',
      actor: { type: 'agent', id: seller, label: 'Un agente' },
      target: { type: 'agent', id: helper },
      taskId: await taskIn(),
      data: { handoffId: 'h', fromAgentId: seller, summary: ofNobody, dueAt: null },
    })
    // And one of a task that is sent to a department is of that one too, before it has gone through it.
    await record({
      type: 'mail.received',
      actor: { type: 'external', id: null, label: 'Cliente' },
      target: { type: 'department', id: support },
      taskId: await taskIn(sales),
      data: { threadId: 'h', messageId: 'm', from: 'cliente', subject: arrives },
    })
    const [inSales, inSupport, nowhere] = [
      await join('employee', { worksIn: sales }),
      await join('employee', { worksIn: support }),
      await join('employee', { worksIn: null }),
    ]
    const reads = async ({ browser }: { browser: Browser }) => {
      const seen = JSON.stringify(await historyOf(browser))
      return [mailTo, between, ofNobody, arrives].filter((text) => seen.includes(text))
    }
    expect(await reads(inSales)).toEqual([between, arrives])
    expect(await reads(inSupport)).toEqual([mailTo, between, arrives])
    expect(await reads(nowhere)).toEqual([])
  })

  it('is also of the departments that its task has gone through, but not how an agent is', async () => {
    const { sales, support, join, seller, record, set, inCompany, taskIn } = await openCompany()
    const taskId = await taskIn(sales, support)
    const { browser } = await join('employee', { worksIn: support })
    await set(seller, { detail: 'Leyendo', taskId })
    for (const event of everyEventOf(seller, taskId, 'panaderia')) await record(event)
    const uncut = await inCompany((tx) => readUncut(tx))
    // How it is, only for whoever reads its department as well.
    expect(await historyOf(browser)).toEqual(
      uncut.map((event) => (event.type === 'agent.state' ? withoutDetails(event) : event)),
    )
  })

  it('is only for who reads the whole company when the agent is not there any more', async () => {
    const { owner, sales, join, seller, set, inCompany } = await openCompany()
    const { browser } = await join('employee', { worksIn: sales })
    await set(seller, { detail: 'panaderia' })
    expect(JSON.stringify(await historyOf(browser))).toContain('panaderia')
    await inCompany((tx) => tx.delete(agents).where(eq(agents.id, seller)))
    expect(JSON.stringify(await historyOf(browser))).not.toContain('panaderia')
    expect(JSON.stringify(await historyOf(owner.browser))).toContain('panaderia')
  })
})

describe('what somebody can read changes while they have the channel open', () => {
  it('counts from the next event: with what they are now, and not with what they were', async () => {
    const { owner, sales, support, join, seller, helper, set } = await openCompany()
    const laura = await join('employee', { worksIn: sales })
    const stream = await listen(laura.browser)
    await set(seller, { detail: 'antes ventas' })
    await set(helper, { detail: 'antes soporte' })
    await expect.poll(() => eventsIn(stream.text())).toHaveLength(2)

    const record = await getPerson(owner.browser, laura.personId ?? '')
    expect((await updatePerson(owner.browser, record, { departmentId: support })).status).toBe(200)
    await set(seller, { detail: 'despues ventas' })
    await set(helper, { detail: 'despues soporte' })
    await expect.poll(() => eventsIn(stream.text())).toHaveLength(4)
    expect(
      eventsIn(stream.text()).map((event) => 'detail' in event.data && event.data.detail),
    ).toEqual(['antes ventas', null, null, 'despues soporte'])

    // And without a role that reads, nothing else comes whole, in the same channel.
    await owner.browser.call('deletePerson', { params: { personId: record.id } })
    await set(helper, { detail: 'ya no' })
    await expect.poll(() => eventsIn(stream.text())).toHaveLength(5)
    expect(stream.text()).not.toContain('ya no')
    expect(stream.isClosed(), 'sigue viendo moverse la oficina').toBe(false)
    await stream.close()
  })
})

describe('the picture and the events, cut for the same person', () => {
  it('fit together: the picture of before with its events gives the picture of now', async () => {
    const { owner, sales, support, join, seller, helper, boss, set, taskIn } = await openCompany()
    const stranger = await join('employee', { worksIn: null })
    const readers = [
      owner,
      await join('employee', { worksIn: sales }),
      stranger,
      await join('employee', { worksIn: support }),
      await join('manager', { manages: [support], worksIn: sales }),
    ]
    // The second one is not of the department of whoever does it.
    const [one, two, three] = [await taskIn(sales), await taskIn(sales), await taskIn()]
    await set(seller, { detail: 'antes', taskId: one, deadlineAt: new Date('2027-01-01') })
    await set(helper, { state: 'waiting_person', detail: 'antes', taskId: two })
    const before = await Promise.all(readers.map(({ browser }) => snapshotOf(browser)))
    await set(seller, { state: 'waiting_person', detail: 'Falta un dato', taskId: one })
    await set(helper, { detail: 'Sigue', taskId: two, deadlineAt: new Date('2027-01-02') })
    await set(boss, { detail: 'Reparte', taskId: three })
    await set(seller, { state: 'stuck', detail: null, taskId: one })
    await set(helper, { state: 'waiting_approval', detail: 'Responder a un cliente', taskId: two })
    for (const [index, { browser }] of readers.entries()) {
      const start = before[index]
      const events = await historyOf(browser, start?.seq)
      expect(events).toHaveLength(5)
      const now = await snapshotOf(browser)
      // Whoever it is that looks: it would say how long a person takes to approve it.
      expect(now.agents.find(({ agentId }) => agentId === helper)).toMatchObject({
        state: 'waiting_approval',
        since: null,
      })
      const replayed = events.reduce(applyOfficeEvent, start?.agents ?? [])
      // The clock of the change and the one of its event are a moment apart.
      const withoutClock = (list: readonly AgentLive[]) =>
        list.map(({ since, ...rest }) => ({ ...rest, saysSince: since !== null }))
      expect(withoutClock(replayed)).toEqual(withoutClock(now.agents))
    }
    const [whole, cut] = [await snapshotOf(owner.browser), await snapshotOf(stranger.browser)]
    expect(cut.agents).toEqual(whole.agents.map(agentWithoutDetails))
    expect(cut.agents).not.toEqual(whole.agents)
  })
})
