import { randomUUID } from 'node:crypto'
import type { HaltScope } from '@office/contracts/api'
import { asc, desc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { lockHalts, setHalt } from '../../src/modules/agents/halts.ts'
import { isHalted, setAgentState } from '../../src/modules/agents/index.ts'
import { agent } from '../../src/modules/agents/tables.ts'
import { auditLog } from '../../src/modules/audit/tables.ts'
import { addAgent, lastChange } from './agents.ts'
import { openTestApp, type TestApp, type TestCompany } from './app.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { door, untilWaiting } from './waiting.ts'

type Who = Pick<Awaited<ReturnType<TestCompany['join']>>, 'browser' | 'userId' | 'name'>

let test: TestDatabase
let app: TestApp
let company: TestCompany
/** Runs sales, and nothing else. */
let manager: Who
/** One in each department, and the orchestrator. */
let seller: string
let helper: string
let orchestrator: string
beforeAll(async () => {
  test = await createTestDatabase()
  app = await openTestApp(test)
})
afterAll(async () => {
  await app?.close()
  await test?.destroy()
})
beforeEach(async () => {
  company = await app.company()
  manager = await company.join('manager', { name: 'Raúl Peña', manages: [company.sales] })
  ;[seller, helper, orchestrator] = await inCompany(async (tx) => {
    const [first] = await tx.select().from(agent).where(eq(agent.orchestrator, true))
    return [
      await addAgent(tx, { name: 'Agente de ventas', departmentId: company.sales }),
      await addAgent(tx, { name: 'Agente de soporte', departmentId: company.support }),
      first?.id ?? '',
    ]
  })
})

const inCompany = <T>(run: Parameters<typeof test.database.withOrg<T>>[1]) =>
  test.database.withOrg(company.orgId, run)
const everything: HaltScope = { type: 'organization' }
const only = (id: string): HaltScope => ({ type: 'agent', id })
const all = (id: string): HaltScope => ({ type: 'department', id })
const change = (
  halted: boolean,
  scope: HaltScope,
  { browser }: Who = company.owner,
  reason: string | null = null,
) => browser.call('haltAgents', { body: { scope, halted, reason } })
const halted = () =>
  inCompany(async (tx) => {
    const who = { orchestrator, seller, helper }
    const stopped: string[] = []
    for (const [name, id] of Object.entries(who)) if (await isHalted(tx, id)) stopped.push(name)
    return stopped
  })
const shown = async () => {
  const { data } = await company.owner.browser.call('getSnapshot')
  const names = new Map([
    [orchestrator, 'orchestrator'],
    [seller, 'seller'],
    [helper, 'helper'],
  ])
  return data.agents.flatMap((one) => (one.halted ? [names.get(one.agentId) ?? one.name] : []))
}
const lastAudit = () =>
  inCompany(async (tx) => {
    const [row] = await tx.select().from(auditLog).orderBy(desc(auditLog.at)).limit(1)
    return row
  })

const system = { type: 'system' as const, id: null, label: 'Prueba' }
/** What is on, as whoever stopped it left it. */
const stops = async () => {
  const { data } = await company.owner.browser.call('listHalts')
  return data.halts.map(({ scope, level, by, reason }) => [scope.type, level, by.label, reason])
}
/** What happens when somebody does something just while another person is stopping or starting. */
async function meanwhile<T>(halted: boolean, scope: HaltScope, start: () => Promise<T>) {
  const [changed, end] = [door(), door()]
  const changing = inCompany(async (tx) => {
    await setHalt(tx, system, 'organization', { scope, halted, reason: null })
    changed.open()
    await end.opened
  })
  await changed.opened
  const started = start()
  await untilWaiting(test, 1, started)
  end.open()
  await changing
  return started
}

describe('stopping', () => {
  it.each([
    ['an agent', () => only(seller), ['seller']],
    ['a department', () => all(company.support), ['helper']],
    ['the whole company', () => everything, ['orchestrator', 'seller', 'helper']],
  ])('%s stops who it says, and the office shows it', async (_, scope, who) => {
    expect((await change(true, scope())).status).toBe(200)
    expect(await halted()).toEqual(who)
    expect((await shown()).toSorted()).toEqual(who.toSorted())
    await change(false, scope())
    expect(await halted()).toEqual([])
    expect(await shown()).toEqual([])
  })

  it('is one thing each time: lifting one does not wake whom somebody stopped on purpose', async () => {
    await change(true, only(seller))
    await change(true, all(company.sales))
    await change(true, everything)
    await change(false, everything)
    expect(await halted()).toEqual(['seller'])
    await change(false, all(company.sales))
    expect(await halted()).toEqual(['seller'])
    expect(await shown()).toEqual(['seller'])
    await change(false, only(seller))
    expect(await halted()).toEqual([])
  })

  it('does not touch what an agent was doing, and starting again goes on from there', async () => {
    const actor = system
    const deadlineAt = new Date('2027-03-01T10:00:00Z')
    const taskId = randomUUID()
    const doing = { agentId: seller, state: 'working', detail: 'Leyendo la tarifa' } as const
    await inCompany((tx) => setAgentState(tx, { ...doing, actor, taskId, deadlineAt }))
    const seen = async () => {
      const { data } = await company.owner.browser.call('getSnapshot')
      return data.agents.find(({ agentId }) => agentId === seller)
    }
    const before = await seen()
    await change(true, only(seller))
    expect(await seen()).toEqual({ ...before, halted: true })
    await change(false, only(seller))
    expect(await seen()).toEqual(before)
  })

  it('reaches whoever arrives later, and lets go whoever leaves', async () => {
    await change(true, all(company.support))
    const { browser } = company.owner
    const body = {
      name: 'Agente nuevo',
      departmentId: company.support,
      color: '#335577',
      instructions: '',
      tools: [],
      autonomy: null,
      perTaskUsd: null,
      perDayUsd: null,
    }
    const { data: late } = await browser.call('createAgent', { body })
    expect(await inCompany((tx) => isHalted(tx, late.id))).toBe(true)
    expect(await shown()).toEqual(expect.arrayContaining(['Agente nuevo', 'helper']))

    const params = { agentId: late.id }
    const moved = await browser.call('updateAgent', {
      params,
      body: { ...body, departmentId: company.sales, basedOn: late.updatedAt },
    })
    expect(moved.status).toBe(200)
    expect(await inCompany((tx) => isHalted(tx, late.id))).toBe(false)
    expect(await shown()).toEqual(['helper'])
    const basedOn = moved.data.updatedAt
    await browser.call('updateAgent', { params, body: { ...body, basedOn } })
    expect(await shown()).toEqual(expect.arrayContaining(['Agente nuevo', 'helper']))
  })

  it('is also how an agent that has been deleted stays: nothing else is done for it', async () => {
    await inCompany((tx) => tx.delete(agent).where(eq(agent.id, helper)))
    expect(await inCompany((tx) => isHalted(tx, helper))).toBe(true)
  })

  it('while somebody starts everybody again does not leave the office showing half of each', async () => {
    await change(true, everything)
    await meanwhile(false, everything, () => change(true, all(company.sales)))
    expect(await halted()).toEqual(['seller'])
    expect(await shown()).toEqual(['seller'])
  })

  it('reaches whoever is arriving at that very moment, new or from somewhere else', async () => {
    const { browser } = company.owner
    const body = {
      name: 'Agente nuevo',
      departmentId: company.support,
      color: '#335577',
      instructions: '',
      tools: [],
      autonomy: null,
      perTaskUsd: null,
      perDayUsd: null,
    }
    await meanwhile(true, all(company.support), () => browser.call('createAgent', { body }))
    expect((await shown()).toSorted()).toEqual(['Agente nuevo', 'helper'])
    const basedOn = await inCompany((tx) => lastChange(tx, seller))
    await meanwhile(false, all(company.support), () =>
      browser.call('updateAgent', { params: { agentId: seller }, body: { ...body, basedOn } }),
    )
    expect(await shown()).toEqual([])
  })

  it('is up to whoever runs that part, and nobody else', async () => {
    const auditor = await company.join('auditor')
    const employee = await company.join('employee', { worksIn: company.sales })
    for (const who of [manager, auditor, employee]) {
      for (const scope of [everything, all(company.support), only(helper), only(orchestrator)]) {
        const { status, error } = await change(true, scope, who)
        expect([status, error?.code], `${who.name} ${scope.type}`).toEqual([403, 'forbidden'])
      }
    }
    for (const who of [auditor, employee]) {
      expect((await change(true, only(seller), who)).status).toBe(403)
    }
    expect(await halted()).toEqual([])
    expect((await change(true, only(seller), manager)).status).toBe(200)
    expect((await change(true, all(company.sales), manager)).status).toBe(200)
  })

  it('needs something that exists', async () => {
    for (const scope of [only(randomUUID()), only('nadie'), all(randomUUID()), all('nada')]) {
      const { status, error } = await change(true, scope)
      expect(status).toBe(400)
      expect(error?.issues?.[0]?.path).toEqual(['scope', 'id'])
    }
  })

  it('leaves written who did it and why, and only when something has changed', async () => {
    await change(true, only(seller), manager, 'Ha contestado mal a un cliente')
    expect(await lastAudit()).toMatchObject({
      action: 'agents.halted',
      actor: { type: 'user', id: manager.userId, label: 'Raúl Peña' },
      subject: { type: 'agent', id: seller, label: 'Agente de ventas' },
      departmentId: company.sales,
      data: { reason: 'Ha contestado mal a un cliente' },
    })
    const count = () => inCompany((tx) => tx.$count(auditLog))
    const before = await count()
    await change(true, only(seller), manager)
    await change(false, only(helper))
    expect(await count()).toBe(before)
    await change(false, only(seller))
    expect(await lastAudit()).toMatchObject({ action: 'agents.resumed', subject: { id: seller } })
  })
})

describe('what two people stop', () => {
  /** An agent and a department that the one who runs sales can stop, and so can the owner. */
  const both: [string, () => HaltScope][] = [
    ['an agent', () => only(seller)],
    ['a department', () => all(company.sales)],
  ]

  it.each(both)('is stopped twice, each with its reason: %s', async (_, scope) => {
    const { owner } = company
    await change(true, scope(), manager, 'Ha contestado mal')
    const { status, data } = await change(true, scope(), owner, 'Hasta que lo hablemos')
    expect(status).toBe(200)
    expect(data.halts).toHaveLength(2)
    expect(await stops()).toEqual([
      [scope().type, 'organization', owner.name, 'Hasta que lo hablemos'],
      [scope().type, 'department', 'Raúl Peña', 'Ha contestado mal'],
    ])
    expect(await lastAudit()).toMatchObject({
      action: 'agents.halted',
      actor: { id: owner.userId },
      data: { reason: 'Hasta que lo hablemos' },
    })
  })

  it.each(both)(
    'goes on being stopped when whoever runs the department lifts theirs: %s',
    async (_, scope) => {
      await change(true, scope(), company.owner, 'Hasta que lo hablemos')
      await change(true, scope(), manager, 'Ha contestado mal')
      const { status, data } = await change(false, scope(), manager)
      expect(status).toBe(200)
      // The answer says that it is still stopped, and who to ask.
      expect(data.halts).toMatchObject([
        { scope: scope(), level: 'organization', by: { label: company.owner.name } },
      ])
      expect(await halted()).toEqual(['seller'])
      expect(await shown()).toEqual(['seller'])
      expect(await lastAudit()).toMatchObject({
        action: 'agents.resumed',
        actor: { id: manager.userId },
        data: { lifted: [{ level: 'department', by: 'Raúl Peña' }] },
      })
    },
  )

  it.each(both)(
    'is not started again by whoever has no say in it, who is told whose it is: %s',
    async (_, scope) => {
      await change(true, scope(), company.owner)
      const count = () => inCompany((tx) => tx.$count(auditLog))
      const before = await count()
      const { status, error } = await change(false, scope(), manager)
      expect([status, error?.code]).toEqual([403, 'forbidden'])
      expect(error?.message).toContain(company.owner.name)
      expect(await halted()).toEqual(['seller'])
      expect(await count()).toBe(before)
    },
  )

  it.each(both)('is started again at once by whoever runs the company: %s', async (_, scope) => {
    await change(true, scope(), manager, 'Ha contestado mal')
    await change(true, scope(), company.owner)
    const { data } = await change(false, scope(), company.owner)
    expect(data.halts).toEqual([])
    expect(await halted()).toEqual([])
    const lifted = [
      { level: 'department', by: 'Raúl Peña' },
      { level: 'organization', by: company.owner.name },
    ]
    expect((await lastAudit())?.data).toEqual({
      reason: null,
      lifted: expect.arrayContaining(lifted),
    })
  })

  it('is up to whoever runs the department where the agent is now', async () => {
    const other = await company.join('manager', {
      name: 'Nuria Campos',
      manages: [company.support],
    })
    await change(true, only(seller), manager)
    await inCompany((tx) =>
      tx.update(agent).set({ departmentId: company.support }).where(eq(agent.id, seller)),
    )
    expect((await change(false, only(seller), manager)).status).toBe(403)
    expect((await change(false, only(seller), other)).data.halts).toEqual([])
    expect(await halted()).toEqual([])
  })
})

describe('getting round what the owner has stopped', () => {
  /** Runs both departments, and not the company. */
  let boss: Who
  beforeEach(async () => {
    boss = await company.join('manager', {
      name: 'Rosa Gil',
      manages: [company.sales, company.support],
    })
  })
  const agentNow = async () => {
    const [row] = await inCompany((tx) => tx.select().from(agent).where(eq(agent.id, seller)))
    return row
  }
  async function move({ browser }: Who, changes: { departmentId?: string; name?: string } = {}) {
    const body = {
      name: 'Agente de ventas',
      departmentId: company.support,
      color: '#335577',
      instructions: '',
      tools: [],
      autonomy: null,
      perTaskUsd: null,
      perDayUsd: null,
      basedOn: await inCompany((tx) => lastChange(tx, seller)),
      ...changes,
    }
    return browser.call('updateAgent', { params: { agentId: seller }, body })
  }
  const remove = ({ browser }: Who) => browser.call('deleteAgent', { params: { agentId: seller } })

  it('is not done by taking the agent to another department', async () => {
    await change(true, all(company.sales), company.owner)
    const { status, error } = await move(boss)
    expect([status, error?.code]).toEqual([403, 'forbidden'])
    // They are told who to ask.
    expect(error?.message).toContain(company.owner.name)
    expect(await agentNow()).toMatchObject({ departmentId: company.sales })
    expect(await halted()).toEqual(['seller'])
    expect(await shown()).toEqual(['seller'])
  })

  it.each<[string, () => HaltScope, string]>([
    ['the agent', () => only(seller), 'ha parado a «Agente de ventas»'],
    ['its department', () => all(company.sales), 'ha parado el departamento de «Agente de ventas»'],
  ])('is not done by deleting it, when what is stopped is %s', async (_, scope, said) => {
    await change(true, scope(), company.owner)
    const { status, error } = await remove(boss)
    expect([status, error?.code]).toEqual([403, 'forbidden'])
    expect(error?.message).toContain(`${company.owner.name} ${said}`)
    expect(await agentNow()).toBeDefined()
    expect(await stops()).toHaveLength(1)
  })

  it.each<[string, () => Promise<{ status: number }>]>([
    ['moving', () => move(boss)],
    ['deleting', () => remove(boss)],
  ])('is not done either by %s it just while the owner is stopping it', async (_, act) => {
    expect((await meanwhile(true, all(company.sales), act)).status).toBe(403)
    expect(await halted()).toEqual(['seller'])
  })

  it('does not leave the owner and whoever deletes it waiting for each other', async () => {
    const [begun, end] = [door(), door()]
    const stopping = inCompany(async (tx) => {
      await lockHalts(tx)
      begun.open()
      await end.opened
      // From here on it needs the state of the agent.
      const scope = all(company.sales)
      await setHalt(tx, system, 'organization', { scope, halted: true, reason: null })
    })
    await begun.opened
    const removing = remove(boss)
    await untilWaiting(test, 1, removing)
    end.open()
    await stopping
    expect((await removing).status).toBe(403)
    expect(await shown()).toEqual(['seller'])
  })

  it('takes nothing away from who runs the department when nothing is got round', async () => {
    // It goes with the agent, and so does the one of everybody.
    await change(true, only(seller), company.owner)
    await change(true, everything, company.owner)
    expect((await move(boss)).status).toBe(200)
    await change(false, everything, company.owner)
    expect(await halted()).toEqual(['seller'])
    await change(false, only(seller), company.owner)
    // Changing anything else is no way out.
    await change(true, all(company.support), company.owner)
    expect((await move(boss, { name: 'Agente de siempre' })).status).toBe(200)
    expect(await halted()).toEqual(['seller', 'helper'])
    await change(false, all(company.support), company.owner)
    // Nor is it to leave behind what they could lift themselves.
    await change(true, all(company.support), boss)
    expect((await move(boss, { departmentId: company.sales })).status).toBe(200)
    await change(true, only(seller), boss)
    await change(true, everything, company.owner)
    expect((await remove(boss)).status).toBe(200)
  })

  it('is no such thing when whoever does it could lift it: the owner, or who runs it all', async () => {
    const admin = await company.join('admin')
    await change(true, all(company.sales), company.owner)
    expect((await move(admin)).status).toBe(200)
    expect(await halted()).toEqual([])
    expect((await move(company.owner, { departmentId: company.sales })).status).toBe(200)
    await change(true, only(seller), company.owner)
    expect((await remove(admin)).status).toBe(200)
  })
})

describe('what is stopped', () => {
  it('says what, who did it and why, from the widest to the narrowest', async () => {
    await change(true, only(seller), manager, 'Ha contestado mal')
    await change(true, only(helper))
    await change(true, all(company.sales))
    await change(true, all(company.support))
    const { data } = await change(true, everything, company.owner, 'Inventario anual')
    const by = { type: 'user', id: company.owner.userId, label: company.owner.name }
    const inOffice = await inCompany((tx) =>
      tx.select({ id: agent.id }).from(agent).orderBy(asc(agent.id)),
    )
    const [first, ...rest] = data.halts
    expect(first).toEqual({
      scope: { type: 'organization' },
      level: 'organization',
      by,
      reason: 'Inventario anual',
      at: expect.any(String),
      agentIds: expect.arrayContaining(inOffice.map(({ id }) => id)),
    })
    expect(rest.map(({ scope, reason, agentIds }) => ({ scope, reason, agentIds }))).toEqual([
      { scope: all(company.support), reason: null, agentIds: [helper] },
      { scope: all(company.sales), reason: null, agentIds: [seller] },
      { scope: only(helper), reason: null, agentIds: [helper] },
      { scope: only(seller), reason: 'Ha contestado mal', agentIds: [seller] },
    ])
    expect(rest.at(-1)?.by).toMatchObject({ id: manager.userId, label: 'Raúl Peña' })
    expect((await company.owner.browser.call('listHalts')).data).toEqual(data)
  })

  it('is told to each one about the agents they can look into', async () => {
    for (const scope of [only(helper), all(company.support), only(seller), everything]) {
      await change(true, scope)
    }
    const seenBy = async ({ browser }: Who) =>
      (await browser.call('listHalts')).data.halts.map(({ scope, agentIds }) => ({
        scope: 'id' in scope ? scope.id : scope.type,
        agentIds: agentIds.toSorted(),
      }))
    // Whoever runs sales can also ask the orchestrator for something.
    expect(await seenBy(manager)).toEqual([
      { scope: 'organization', agentIds: [seller, orchestrator].toSorted() },
      { scope: seller, agentIds: [seller] },
    ])
    const employee = await company.join('employee', { worksIn: company.support })
    expect(await seenBy(employee)).toEqual([
      { scope: 'organization', agentIds: [helper] },
      { scope: company.support, agentIds: [helper] },
      { scope: helper, agentIds: [helper] },
    ])
    const outside = await company.join('employee')
    expect(await seenBy(outside)).toEqual([{ scope: 'organization', agentIds: [] }])
  })

  it('a department without agents is shown stopped too, for whoever comes later to know', async () => {
    await inCompany((tx) => tx.delete(agent).where(eq(agent.id, helper)))
    const { data } = await change(true, all(company.support))
    expect(data.halts).toMatchObject([{ scope: all(company.support), agentIds: [] }])
  })
})
