import { randomUUID } from 'node:crypto'
import type { AgentInput, OrganizationPolicy, PolicyLevel } from '@office/contracts/api'
import { desc } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_POLICY, NOTHING_OF_ITS_OWN } from '../../src/modules/agents/limits.ts'
import { auditLog } from '../../src/modules/audit/tables.ts'
import { openTestApp, type TestApp, type TestCompany } from './app.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let test: TestDatabase
let app: TestApp
let company: TestCompany
/** Runs sales, and nothing else. */
let manager: Awaited<ReturnType<TestCompany['join']>>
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
})

const ofCompany = (fields: Partial<OrganizationPolicy> = {}) => ({ ...DEFAULT_POLICY, ...fields })
const ofDepartment = (fields: Partial<PolicyLevel> = {}) => ({ ...NOTHING_OF_ITS_OWN, ...fields })
const setCompany = (fields: Partial<OrganizationPolicy>, { browser } = company.owner) =>
  browser.call('updateOrganizationPolicy', { body: ofCompany(fields) })
const setDepartment = (
  fields: Partial<PolicyLevel>,
  { browser } = company.owner,
  departmentId: string = company.sales,
) =>
  browser.call('updateDepartmentPolicy', { params: { departmentId }, body: ofDepartment(fields) })
const agentInput = (fields: Partial<AgentInput> = {}): AgentInput => ({
  name: 'Agente de ventas',
  departmentId: company.sales,
  color: '#335577',
  instructions: '',
  tools: [],
  autonomy: null,
  perTaskUsd: null,
  perDayUsd: null,
  ...fields,
})
const create = (fields: Partial<AgentInput> = {}) =>
  company.owner.browser.call('createAgent', { body: agentInput(fields) })
const audit = () =>
  test.database.withOrg(company.orgId, (tx) =>
    tx.select().from(auditLog).orderBy(desc(auditLog.at)),
  )

describe('the limits of a company', () => {
  it('are those of the brief until somebody changes them, with every department in order', async () => {
    const { status, data } = await company.owner.browser.call('getPolicy')
    expect(status).toBe(200)
    expect(data).toEqual({
      organization: {
        autonomy: 'supervised',
        ceiling: 'autonomous',
        perTaskUsd: 0.25,
        perDayUsd: 2,
        forbiddenTools: [],
      },
      departments: [
        { departmentId: company.support, ...NOTHING_OF_ITS_OWN },
        { departmentId: company.sales, ...NOTHING_OF_ITS_OWN },
      ],
    })
  })

  it('apply to every agent as soon as they change, and it is written down who did it', async () => {
    const { data: agent } = await create({ tools: ['mail.reply'], autonomy: 'autonomous' })
    const { status, data } = await setCompany({
      ceiling: 'supervised',
      perDayUsd: 1,
      forbiddenTools: ['mail.reply'],
    })
    expect(status).toBe(200)
    expect(data.organization).toMatchObject({ ceiling: 'supervised', perDayUsd: 1 })
    const params = { agentId: agent.id }
    const { data: after } = await company.owner.browser.call('getAgent', { params })
    // What was decided for it is still there. What applies is something else.
    expect(after).toMatchObject({
      autonomy: 'autonomous',
      tools: ['mail.reply'],
      effective: { autonomy: 'supervised', perDayUsd: 1, tools: [] },
    })
    const [last] = await audit()
    expect(last).toMatchObject({
      action: 'policy.updated',
      actor: { type: 'user', id: company.owner.userId },
      subject: { type: 'organization', id: company.orgId, label: 'Taller Sur' },
      departmentId: null,
      data: {
        before: { ceiling: 'autonomous', perDayUsd: 2, forbiddenTools: [] },
        after: { ceiling: 'supervised', perDayUsd: 1, forbiddenTools: ['mail.reply'] },
      },
    })
  })

  it('leave no trace when nothing changes', async () => {
    const before = await audit()
    expect((await setCompany({})).status).toBe(200)
    expect((await setDepartment({})).status).toBe(200)
    expect(await audit()).toEqual(before)
  })

  it('are seen by whoever answers for the money, each in their part, and by nobody else', async () => {
    await setDepartment({ perDayUsd: 0.5 })
    const auditor = await company.join('auditor')
    const { data: all } = await auditor.browser.call('getPolicy')
    expect(all.departments).toHaveLength(2)
    const { data: part } = await manager.browser.call('getPolicy')
    expect(part.departments).toEqual([
      { departmentId: company.sales, ...NOTHING_OF_ITS_OWN, perDayUsd: 0.5 },
    ])
    const employee = await company.join('employee', { worksIn: company.sales })
    expect((await employee.browser.call('getPolicy')).status).toBe(403)
  })

  it('are changed by whoever runs that level, and nobody else', async () => {
    const auditor = await company.join('auditor')
    const employee = await company.join('employee', { worksIn: company.sales })
    for (const who of [manager, auditor, employee]) {
      expect((await setCompany({ perDayUsd: 9 }, who)).status, who.name).toBe(403)
      expect((await setDepartment({}, who, company.support)).status, who.name).toBe(403)
    }
    for (const who of [auditor, employee]) {
      expect((await setDepartment({ perDayUsd: 1 }, who)).status, who.name).toBe(403)
    }
    expect((await setDepartment({ perDayUsd: 1 }, manager)).status).toBe(200)
  })

  it('need a department that exists', async () => {
    for (const departmentId of [randomUUID(), 'inventado']) {
      expect((await setDepartment({}, company.owner, departmentId)).status).toBe(404)
    }
  })
})

describe('asking for more than there is above', () => {
  it('is refused for a department, saying how much there is', async () => {
    await setCompany({ ceiling: 'semiautonomous', autonomy: 'supervised', perTaskUsd: 0.1 })
    const { status, error } = await setDepartment(
      { ceiling: 'autonomous', autonomy: 'autonomous', perTaskUsd: 0.2, perDayUsd: 2.5 },
      manager,
    )
    expect(status).toBe(400)
    expect(error?.issues).toEqual([
      { path: ['autonomy'], message: 'La empresa no pasa de «semiautónomo».' },
      { path: ['ceiling'], message: 'La empresa no pasa de «semiautónomo».' },
      { path: ['perTaskUsd'], message: 'La empresa da como mucho 0,10 $ por tarea.' },
      { path: ['perDayUsd'], message: 'La empresa da como mucho 2,00 $ al día.' },
    ])
    const exactly = { ceiling: 'semiautonomous', perTaskUsd: 0.1, perDayUsd: 2 } as const
    expect((await setDepartment(exactly, manager)).status).toBe(200)
  })

  it('is refused for an agent, and it says who gives less', async () => {
    await setCompany({ forbiddenTools: ['mail.reply'] })
    await setDepartment({ ceiling: 'supervised', perDayUsd: 0.5, forbiddenTools: ['work.find'] })
    const { status, error } = await create({
      autonomy: 'semiautonomous',
      perTaskUsd: 0.3,
      perDayUsd: 1,
      tools: ['documents.search', 'work.find', 'mail.reply'],
    })
    expect(status).toBe(400)
    expect(error?.issues).toEqual([
      { path: ['autonomy'], message: 'Su departamento no pasa de «supervisado».' },
      { path: ['perTaskUsd'], message: 'La empresa da como mucho 0,25 $ por tarea.' },
      { path: ['perDayUsd'], message: 'Su departamento da como mucho 0,50 $ al día.' },
      { path: ['tools', 1], message: 'Su departamento no permite «Consultar tareas».' },
      { path: ['tools', 2], message: 'La empresa no permite «Responder a un cliente».' },
    ])
    const alone = await create({ perDayUsd: 1 })
    expect(alone.error?.message).toBe('Su departamento da como mucho 0,50 $ al día.')
  })

  it('is refused within the same level: nobody goes over their own ceiling', async () => {
    const both = { autonomy: 'autonomous', ceiling: 'supervised' } as const
    for (const { status, error } of [await setCompany(both), await setDepartment(both)]) {
      expect(status).toBe(400)
      expect(error?.issues).toEqual([
        {
          path: ['autonomy'],
          message: 'No puede pasar de «supervisado», que es el techo que se pone aquí mismo.',
        },
      ])
    }
  })

  it('does not get in the way of anything else when it is above where it has been cut', async () => {
    const own = { autonomy: 'autonomous', perDayUsd: 2, tools: ['mail.reply'] } as const
    const { data: agent } = await create({ ...own, tools: [...own.tools] })
    await setDepartment({ perDayUsd: 1.5 })
    await setCompany({ ceiling: 'supervised', perDayUsd: 1, forbiddenTools: ['mail.reply'] })
    const params = { agentId: agent.id }
    const change = (fields: Partial<AgentInput>) =>
      company.owner.browser.call('updateAgent', {
        params,
        body: agentInput({ ...own, tools: [...own.tools], ...fields }),
      })
    const renamed = await change({ name: 'Agente de ofertas' })
    expect(renamed).toMatchObject({
      status: 200,
      data: { effective: { autonomy: 'supervised', perDayUsd: 1, tools: [] } },
    })
    expect((await change({ perDayUsd: 1.9 })).status).toBe(400)
    const { status } = await setDepartment({ perDayUsd: 1.5, perTaskUsd: 0.1 })
    expect(status).toBe(200)
  })
})
