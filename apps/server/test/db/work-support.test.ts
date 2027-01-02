import { brisaNorte } from '@office/testkit'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  beat,
  costOfSteps,
  costOfTask,
  hasContext,
  lockAgents,
  readHeartbeats,
} from '../../src/modules/agents/index.ts'
import { stepContext } from '../../src/modules/agents/tables.ts'
import { listDuties } from '../../src/modules/people/index.ts'
import { personResponsibility } from '../../src/modules/people/tables.ts'
import { seedCompany } from '../../src/seed/demo.ts'
import { type AgentCompany, addSpending, agentCompany } from './agents.ts'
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
    expect(beats.get(us.helper)).toEqual({ at, halted: false })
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
