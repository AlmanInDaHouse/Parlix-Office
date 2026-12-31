import type { ToolName } from '@office/contracts'
import { brisaNorte } from '@office/testkit'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  beat,
  costOfSteps,
  costOfTask,
  hasContext,
  lockAgents,
  mayUse,
  readHeartbeats,
} from '../../src/modules/agents/index.ts'
import { agent, agentGrant, stepContext } from '../../src/modules/agents/tables.ts'
import { listDuties } from '../../src/modules/people/index.ts'
import { personResponsibility } from '../../src/modules/people/tables.ts'
import { seedCompany } from '../../src/seed/demo.ts'
import { type AgentCompany, addSpending, agentCompany, setLimits } from './agents.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { untilWaiting } from './waiting.ts'
import { addStep, addTask, dutyCalled } from './work.ts'

// What the tasks of spec 203 ask of other modules.

let test: TestDatabase
let us: AgentCompany
beforeAll(async () => {
  test = await createTestDatabase()
  us = await agentCompany(test)
})
afterAll(() => test?.destroy())

describe('whether an agent may use a tool', () => {
  const ask = async (tool: string, agentId = us.seller) => {
    const answer = await us.inCompany((tx) => mayUse(tx, agentId, tool))
    return answer.allowed ? 'yes' : answer.why
  }
  const give = (...tools: ToolName[]) =>
    us.inCompany(async (tx) => {
      await tx.delete(agentGrant).where(eq(agentGrant.agentId, us.seller))
      await tx.insert(agentGrant).values(tools.map((tool) => ({ agentId: us.seller, tool })))
    })

  it('goes by what it is allowed to use now, and not when its turn began', async () => {
    await give('documents.search', 'offers.prepare')
    expect(await ask('offers.prepare')).toBe('yes')
    expect(await ask('documents.read')).toContain('Ya no tienes permiso para «Leer un documento»')
    expect(await ask('borrar.todo')).toContain('No tienes ninguna herramienta que se llame así')
    await us.inCompany((tx) => setLimits(tx, { forbiddenTools: ['offers.prepare'] }))
    expect(await ask('offers.prepare')).toContain('Ya no tienes permiso')
    await us.inCompany((tx) => setLimits(tx, { forbiddenTools: [] }))
  })

  it('is no for what leaves the company, however much it is trusted, until somebody can approve it', async () => {
    await give('mail.reply')
    await us.inCompany(async (tx) => {
      await setLimits(tx, { autonomy: 'autonomous' })
      await tx.update(agent).set({ autonomy: 'autonomous' }).where(eq(agent.id, us.seller))
    })
    expect(await ask('mail.reply')).toContain('hace falta que una persona lo apruebe')
  })

  it('lets one that is blocked look things up, and nothing else', async () => {
    await give('documents.search', 'offers.prepare')
    await us.inCompany((tx) =>
      tx.update(agent).set({ autonomy: 'blocked' }).where(eq(agent.id, us.seller)),
    )
    expect(await ask('documents.search')).toBe('yes')
    expect(await ask('offers.prepare')).toContain('Estás bloqueado')
  })
})

describe('the agents that somebody is going to change', () => {
  it('wait for each other, and the ones that do not exist are not there', async () => {
    const nobody = crypto.randomUUID()
    const held = Promise.withResolvers<void>()
    let isFree = false
    const first = us.inCompany(async (tx) => {
      const found = await lockAgents(tx, [us.seller, nobody, us.orchestrator, us.seller])
      expect([...found.keys()].toSorted()).toEqual([us.seller, us.orchestrator].toSorted())
      expect(found.get(us.seller)).toMatchObject({ name: 'Agente de ventas', halted: false })
      await held.promise
      isFree = true
    })
    const second = us.inCompany(async (tx) => {
      await lockAgents(tx, [us.orchestrator])
      return isFree
    })
    await untilWaiting(test, 1, second)
    held.resolve()
    await first
    expect(await second).toBe(true)
  })

  it('give signs of life that say nothing to anybody', async () => {
    const at = new Date('2027-03-01T10:00:00Z')
    await us.inCompany((tx) => beat(tx, us.helper, at))
    const beats = await us.inCompany(readHeartbeats)
    expect(beats.get(us.helper)).toEqual({ at, halted: false, slow: false })
    expect(beats.get(us.seller)?.at).toBeNull()
    const admin = await test.connect('admin')
    expect((await admin.query('SELECT FROM event')).rowCount).toBe(0)
  })
})

it('says what each step and each task have cost, and who pays for the ones that come out of another', async () => {
  const costs = await us.inCompany(async (tx) => {
    const mother = await addTask(tx)
    const daughter = await addTask(tx, { parentTaskId: mother })
    const [one, free] = [
      await addStep(tx, { taskId: mother }),
      await addStep(tx, { taskId: daughter }),
    ]
    await addSpending(tx, { taskId: mother, stepId: one, usd: 0.01 })
    await addSpending(tx, { taskId: mother, stepId: one, usd: 0.02 })
    await addSpending(tx, { taskId: daughter, budgetTaskId: mother, usd: 0.04 })
    const steps = await costOfSteps(tx, [one, free])
    return [
      steps.get(one),
      steps.get(free),
      await costOfTask(tx, { id: mother, isPayer: true }),
      await costOfTask(tx, { id: mother, isPayer: false }),
      await costOfTask(tx, { id: daughter, isPayer: false }),
    ]
  })
  expect(costs).toEqual([0.03, undefined, 0.07, 0.03, 0.04])
})

it('knows which steps have already been given what they need', async () => {
  const [given, other] = await us.inCompany(async (tx) => {
    const ids = [await addStep(tx), await addStep(tx)] as const
    await tx.insert(stepContext).values({
      stepId: ids[0],
      agentId: us.seller,
      agentName: 'Agente de ventas',
      model: 'prueba',
      tools: [],
    })
    return ids
  })
  expect(await us.inCompany((tx) => hasContext(tx, [given, other]))).toEqual(new Set([given]))
})

it('says who has each responsibility: one, several or nobody', async () => {
  await seedCompany(test.config, test.database, brisaNorte)
  const [closing, bills, devices] = [
    dutyCalled('Cierre de ventas'),
    dutyCalled('Facturas y cobros'),
    dutyCalled('Equipos y red'),
  ]
  const marta = brisaNorte.people.find(({ name }) => name === 'Marta Quiroga')?.id ?? ''
  const duties = await test.database.withOrg(brisaNorte.id, async (tx) => {
    await tx.insert(personResponsibility).values({ personId: marta, responsibilityId: closing.id })
    await tx.delete(personResponsibility).where(eq(personResponsibility.responsibilityId, bills.id))
    return listDuties(tx)
  })
  const holdersOf = ({ id }: { id: string }) =>
    duties.find((duty) => duty.id === id)?.people.map(({ name }) => name)
  expect(holdersOf(closing)).toEqual(['Laura Benítez', 'Marta Quiroga'])
  expect(holdersOf(bills)).toEqual([])
  expect(holdersOf(devices)).toEqual(['Omar Haddad'])
})
