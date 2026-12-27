import { randomUUID } from 'node:crypto'
import { Usage } from '@office/contracts/api'
import { getTableColumns } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { OrgTx } from '../../src/db/index.ts'
import { usage } from '../../src/modules/agents/tables.ts'
import { addSpending, setLimits } from './agents.ts'
import { openTestApp, type TestApp, type TestCompany } from './app.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let test: TestDatabase
let app: TestApp
let company: TestCompany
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
})

const spend = (...rows: Parameters<typeof addSpending>[1][]) =>
  test.database.withOrg(company.orgId, async (tx) => {
    for (const row of rows) await addSpending(tx, row)
  })
const ask = (query: { from?: string; to?: string } = {}, { browser } = company.owner) =>
  browser.call('getUsage', { query })
const [ana, bea] = [randomUUID(), randomUUID()]

describe('what agents have cost', () => {
  it('is told by day, department, agent and model, with the most expensive first', async () => {
    const at = new Date('2027-03-10T09:00:00Z')
    const tokens = { inputTokens: 1000, outputTokens: 50 }
    const { sales, support } = company
    await spend(
      { agentId: ana, departmentId: sales, model: 'uno', usd: 0.1, at, ...tokens },
      { agentId: ana, departmentId: sales, model: 'dos', usd: 0.2, at, ...tokens },
      { agentId: bea, departmentId: support, model: 'uno', usd: 0.7, at, ...tokens },
      // Somebody has not finished paying it yet, and it counts already.
      { agentId: bea, departmentId: null, model: 'uno', usd: 0.05, settled: false, at },
      { agentId: bea, departmentId: support, usd: 9, at: new Date('2027-03-12T00:00:00Z') },
      { agentId: bea, departmentId: support, usd: 9, at: new Date('2027-03-08T23:59:59Z') },
    )
    const { status, data } = await ask({
      from: '2027-03-09T00:00:00Z',
      to: '2027-03-12T00:00:00Z',
    })
    expect(status).toBe(200)
    expect(data).toMatchObject({
      from: '2027-03-09T00:00:00.000Z',
      to: '2027-03-12T00:00:00.000Z',
      totalUsd: 1.05,
      byDay: [
        { day: '2027-03-09', usd: 0 },
        { day: '2027-03-10', usd: 1.05 },
        { day: '2027-03-11', usd: 0 },
        { day: '2027-03-12', usd: 0 },
      ],
      byDepartment: [
        { departmentId: support, usd: 0.7, calls: 1 },
        { departmentId: sales, usd: 0.3, calls: 2 },
        { departmentId: null, usd: 0.05, calls: 1 },
      ],
      byAgent: [
        { agentId: bea, usd: 0.75, calls: 2 },
        { agentId: ana, usd: 0.3, calls: 2 },
      ],
      byModel: [
        { model: 'uno', usd: 0.85, calls: 3, inputTokens: 2000, outputTokens: 100 },
        { model: 'dos', usd: 0.2, calls: 1, inputTokens: 1000, outputTokens: 50 },
      ],
    })
  })

  it('goes by the days of Madrid, also the two in which the clock changes', async () => {
    await spend(
      // Half past eleven at night in London is already the next day here.
      { usd: 0.1, at: new Date('2027-01-31T23:30:00Z') },
      { usd: 0.2, at: new Date('2027-03-27T23:30:00Z') },
      { usd: 0.3, at: new Date('2027-03-28T21:59:00Z') },
      { usd: 0.4, at: new Date('2027-03-28T22:00:00Z') },
    )
    const january = await ask({
      from: '2027-01-31T00:00:00+01:00',
      to: '2027-02-02T00:00:00+01:00',
    })
    expect(january.data.byDay).toEqual([
      { day: '2027-01-31', usd: 0 },
      { day: '2027-02-01', usd: 0.1 },
    ])
    const march = await ask({ from: '2027-03-27T00:00:00+01:00', to: '2027-03-30T00:00:00+02:00' })
    expect(march.data.byDay).toEqual([
      { day: '2027-03-27', usd: 0 },
      { day: '2027-03-28', usd: 0.5 },
      { day: '2027-03-29', usd: 0.4 },
    ])
  })

  it('is that of the last thirty days when nobody says which', async () => {
    const { data } = await ask()
    expect(data.byDay).toHaveLength(30)
    expect(data).toMatchObject({ totalUsd: 0, byDepartment: [], byAgent: [], byModel: [] })
    const inMadrid = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' })
    expect(data.byDay.at(-1)?.day).toBe(inMadrid.format(new Date()))
    // They are whole days: from the first minute of the first one.
    expect(data.from).toMatch(/T2[23]:00:00\.000Z$/)
  })

  it('says how much of today is left for everybody', async () => {
    await test.database.withOrg(company.orgId, (tx) => setLimits(tx, { perDayUsd: 1.5 }))
    await spend({ usd: 0.4 }, { usd: 0.2, settled: false }, { usd: 7, at: new Date(0) })
    const past = { from: '2027-03-09T00:00:00Z', to: '2027-03-10T00:00:00Z' }
    for (const query of [{}, past]) {
      expect((await ask(query)).data.today).toEqual({ spentUsd: 0.6, limitUsd: 1.5 })
    }
  })

  it('is told to each one about the departments they answer for', async () => {
    const { sales, support } = company
    await spend(
      { agentId: ana, departmentId: sales, usd: 0.1 },
      { agentId: bea, departmentId: support, usd: 0.7 },
      { agentId: bea, departmentId: null, usd: 0.5 },
    )
    const manager = await company.join('manager', { manages: [sales] })
    const { data } = await ask({}, manager)
    expect(data).toMatchObject({
      totalUsd: 0.1,
      byDepartment: [{ departmentId: sales, usd: 0.1, calls: 1 }],
      byAgent: [{ agentId: ana }],
      byModel: [{ model: 'prueba', usd: 0.1, calls: 1 }],
      // It is the limit that stops everybody, so everybody who spends has to see it coming.
      today: { spentUsd: 1.3 },
    })
    expect(data.byDay.map(({ usd }) => usd).filter(Boolean)).toEqual([0.1])
    const auditor = await company.join('auditor')
    expect((await ask({}, auditor)).data.totalUsd).toBe(1.3)
    const employee = await company.join('employee', { worksIn: sales })
    expect((await ask({}, employee)).status).toBe(403)
  })

  it('is not given to another one, nor forgotten: only how much it was can be put right', async () => {
    await spend({ agentId: ana, departmentId: company.sales, taskId: randomUUID(), usd: 0.1 })
    const inCompany = (run: (tx: OrgTx) => Promise<unknown>) =>
      test.database.withOrg(company.orgId, run)
    const denied = { cause: { code: '42501' } }
    for (const values of [
      { agentId: bea },
      { departmentId: company.support },
      { taskId: null, budgetTaskId: null },
      { stepId: randomUUID() },
      { model: 'otro' },
      { at: new Date(0) },
    ]) {
      await expect(inCompany((tx) => tx.update(usage).set(values))).rejects.toMatchObject(denied)
    }
    await expect(inCompany((tx) => tx.delete(usage))).rejects.toMatchObject(denied)
    await inCompany((tx) => tx.update(usage).set({ usd: 0.2, settled: true, inputTokens: 5 }))
    expect((await ask()).data.byAgent).toEqual([{ agentId: ana, usd: 0.2, calls: 1 }])
  })

  it.each([
    ['the end before the beginning', '2027-03-10T00:00:00Z', '2027-03-09T00:00:00Z', 'to'],
    ['nothing at all', '2027-03-10T00:00:00Z', '2027-03-10T00:00:00Z', 'to'],
    ['more than a year', '2020-01-01T00:00:00Z', '2027-01-01T00:00:00Z', 'from'],
    ['since the beginning of time', '0001-01-01T00:00:00Z', '9999-12-31T00:00:00Z', 'from'],
    ['a year that Postgres does not have', '0000-01-01T00:00:00Z', '0000-01-02T00:00:00Z', 'from'],
    ['days with a year of five figures', '9999-12-20T00:00:00Z', '9999-12-31T23:59:59Z', 'from'],
    ['an end that is too far', '2999-12-20T00:00:00Z', '3000-01-02T00:00:00Z', 'to'],
  ])('is not told for %s', async (_, from, to, field) => {
    const { status, error } = await ask({ from, to })
    expect(status).toBe(400)
    expect(error?.issues?.map(({ path }) => path)).toEqual([[field]])
  })
})

/**
 * Section 12: there is no way to find out what somebody costs, nor how much they ask for. Whoever adds
 * something here has to be sure that it says nothing of any person, and of whoever asked for a task
 * neither.
 */
describe('what a person costs', () => {
  it('is not written down', () => {
    expect(Object.keys(getTableColumns(usage)).toSorted()).toEqual([
      'agentId',
      'at',
      'budgetTaskId',
      'departmentId',
      'id',
      'inputTokens',
      'model',
      'orgId',
      'outputTokens',
      'settled',
      'stepId',
      'taskId',
      'usd',
    ])
  })

  it('is not told', async () => {
    const keysIn = (value: unknown): string[] => {
      if (Array.isArray(value)) return value.flatMap(keysIn)
      if (value === null || typeof value !== 'object') return []
      return Object.entries(value).flatMap(([key, inside]) => [key, ...keysIn(inside)])
    }
    await spend({ agentId: ana, departmentId: company.sales, usd: 0.1 })
    const { data } = await ask()
    const told = [...new Set([...Object.keys(Usage.shape), ...keysIn(data)])]
    expect(told.toSorted()).toEqual([
      'agentId',
      'byAgent',
      'byDay',
      'byDepartment',
      'byModel',
      'calls',
      'day',
      'departmentId',
      'from',
      'inputTokens',
      'limitUsd',
      'model',
      'outputTokens',
      'spentUsd',
      'to',
      'today',
      'totalUsd',
      'usd',
    ])
  })
})
