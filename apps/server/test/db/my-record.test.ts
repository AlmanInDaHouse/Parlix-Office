import { randomUUID } from 'node:crypto'
import type { Person } from '@office/contracts/api'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { agent as agents } from '../../src/modules/agents/tables.ts'
import { listDepartmentCards } from '../../src/modules/org/index.ts'
import { findInDirectory } from '../../src/modules/people/index.ts'
import { readMyRecord } from '../../src/modules/people/my-record.ts'
import { addAgent } from './agents.ts'
import { openTestApp, type TestApp, type TestCompany } from './app.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import {
  type Browser,
  createDuty,
  createPerson,
  getPerson,
  peopleLog,
  updateMine,
  updatePerson,
} from './people.ts'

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

const mine = async (browser: Browser) => (await browser.call('getMyRecord')).data
const agent: { id: string; name: string } = { id: randomUUID(), name: 'Agente de ventas' }
const lookUp = (
  { orgId }: Pick<TestCompany, 'orgId'>,
  query: string,
  { taskId = null, by = agent }: { taskId?: string | null; by?: typeof agent } = {},
) =>
  test.database.withOrg(orgId, async (tx) => {
    const departments = await listDepartmentCards(tx)
    const { output } = await findInDirectory(tx, { agent: by, taskId, departments }, { query })
    return output.people
  })

const schedule = {
  timezone: 'Europe/Madrid',
  days: [{ day: 1, from: '09:00', to: '14:00' }],
}
/** Laura, who works in sales with everything filled in, and has an account. */
async function openCompany() {
  const company = await app.company()
  const { owner, sales, join } = company
  const laura = await join('employee', { name: 'Laura Benítez', worksIn: sales })
  const [closing, offers] = [
    await createDuty(owner.browser, 'Cierre de ventas', sales),
    await createDuty(owner.browser, 'Seguimiento de ofertas', sales),
  ]
  const { data: person } = await updatePerson(
    owner.browser,
    await getPerson(owner.browser, laura.personId ?? ''),
    {
      jobTitle: 'Comercial',
      responsibilityIds: [closing, offers],
      schedule,
      channel: { kind: 'phone', value: '600 000 000' },
    },
  )
  return { ...company, laura, person, closing, offers }
}

/** Everything that an agent gets, one value after another. Nothing is an empty text. */
const valuesOf = (found: object | undefined) =>
  Object.values(found ?? {}).flatMap((value) =>
    Array.isArray(value) ? (value.length > 0 ? value : ['']) : [value ?? ''],
  )

describe('«mi ficha»', () => {
  it('says word for word what an agent gets when it looks that person up', async () => {
    const company = await openCompany()
    const zoe = await company.join('employee', { name: 'Zoe Ruiz', worksIn: null })
    for (const [{ browser }, query] of [
      [company.laura, 'benitez'],
      [zoe, 'zoe'],
    ] as const) {
      const [found] = await lookUp(company, query)
      const { seenByAgents, person } = await mine(browser)
      expect(seenByAgents.map(({ value }) => value)).toEqual(valuesOf(found))
      expect(seenByAgents.map(({ value }) => value)).toContain(person.id)
      for (const { field, usedFor } of seenByAgents) {
        expect(field).not.toBe('')
        expect(usedFor).toMatch(/^Para .+\.$/)
      }
    }
    const { seenByAgents } = await mine(company.laura.browser)
    expect(seenByAgents.map(({ field, value }) => `${field}: ${value}`).slice(1)).toEqual([
      'Nombre: Laura Benítez',
      'Puesto: Comercial',
      'Departamento: Ventas',
      'Responsabilidad: Cierre de ventas',
      'Responsabilidad: Seguimiento de ofertas',
      'Horario: lunes, de 09:00 a 14:00 (Europe/Madrid)',
      'Canal: teléfono: 600 000 000',
    ])
  })

  it('says what they never get, and it is true', async () => {
    const company = await openCompany()
    const { neverSeen, person } = await mine(company.laura.browser)
    expect(neverSeen.length).toBeGreaterThan(1)
    const told = JSON.stringify(await lookUp(company, 'benitez'))
    expect(person.account?.email).toBe(company.laura.email)
    for (const secret of [company.laura.email, company.laura.userId, 'employee', 'topColor']) {
      expect(told).not.toContain(secret)
    }
  })

  it('is corrected by its owner, and it counts from that moment', async () => {
    const company = await openCompany()
    const { laura, person, orgId, sales } = company
    const answer = await updateMine(laura.browser, person, {
      jobTitle: 'Comercial de zona norte',
      schedule: null,
      channel: { kind: 'chat', value: '@laura' },
    })
    expect(answer.status).toBe(200)
    const [found] = await lookUp(company, 'benitez')
    expect(found).toMatchObject({
      jobTitle: 'Comercial de zona norte',
      schedule: null,
      channel: 'chat: @laura',
    })
    expect(answer.data.seenByAgents.map(({ value }) => value)).toEqual(valuesOf(found))
    expect(answer.data.person).toEqual((await mine(laura.browser)).person)
    expect((await peopleLog(test, orgId)).at(-1)).toMatchObject({
      action: 'person.updated',
      actor: { type: 'user', id: laura.userId },
      text: 'ha corregido su ficha',
      details: [{ label: 'Qué ha cambiado', value: 'puesto, horario y canal' }],
      departmentId: sales,
    })
  })

  it('does not let anybody change their own department', async () => {
    const { laura, person, support, owner } = await openCompany()
    const { id: _, account: __, hasAccount: ___, seat: ____, updatedAt, ...fields } = person
    const answer = await laura.browser.request(
      'PUT',
      '/api/me/record',
      { ...fields, departmentId: support, acknowledgedFindings: false, basedOn: updatedAt },
      { 'x-organization-id': laura.browser.company ?? '' },
    )
    expect(answer).toMatchObject({ status: 400, error: { code: 'invalid' } })
    expect(await getPerson(owner.browser, person.id)).toEqual(person)
  })

  it('warns about what does not belong there also to its owner', async () => {
    const { laura, person, orgId } = await openCompany()
    const delicate = { jobTitle: 'Comercial, vuelvo de la baja médica' }
    expect(await updateMine(laura.browser, person, delicate)).toMatchObject({
      status: 422,
      error: { code: 'sensitive_text', issues: [{ path: ['jobTitle'] }] },
    })
    const accepted = { ...delicate, acknowledgedFindings: true }
    expect((await updateMine(laura.browser, person, accepted)).status).toBe(200)
    const last = (await peopleLog(test, orgId)).at(-1)
    expect(last?.details).toContainEqual({
      label: 'Avisos que se han leído y aceptado',
      value: 'puesto',
    })
    expect(JSON.stringify(last)).not.toMatch(/baja|médica/)
  })

  it('does not exist for an account without a record, and says so', async () => {
    const { owner, person } = await openCompany()
    for (const answer of [
      await owner.browser.call('getMyRecord'),
      await updateMine(owner.browser, person, {}),
    ]) {
      expect(answer).toMatchObject({ status: 404, error: { code: 'not_found' } })
      expect(answer.error?.message).toContain('Tu cuenta no tiene ficha')
    }
  })
})

describe('the responsibilities of whoever corrects their own record', () => {
  it('can be taken off, and not put on: nothing of what they sent is saved', async () => {
    const { owner, laura, person, sales, support, closing, offers } = await openCompany()
    const less = await updateMine(laura.browser, person, { responsibilityIds: [closing] })
    expect(less).toMatchObject({ status: 200, data: { person: { responsibilityIds: [closing] } } })

    const before = less.data.person
    const others = [
      offers,
      await createDuty(owner.browser, 'Tarifas', sales),
      await createDuty(owner.browser, 'Quejas', support),
      await createDuty(owner.browser, 'Riesgos'),
    ]
    for (const id of others) {
      const more = await updateMine(laura.browser, before, {
        jobTitle: 'Directora',
        responsibilityIds: [closing, id],
      })
      expect(more).toMatchObject({
        status: 403,
        error: { code: 'forbidden', issues: [{ path: ['responsibilityIds', 1] }] },
      })
      // Nor in the place of the one she has.
      expect((await updateMine(laura.browser, before, { responsibilityIds: [id] })).status).toBe(
        403,
      )
    }
    expect(await getPerson(laura.browser, person.id)).toEqual(before)
  })

  it('can be put on by whoever could do it anyway, and only those', async () => {
    const { owner, sales, support, closing, join } = await openCompany()
    const nuria = await join('manager', { name: 'Nuria', manages: [sales], worksIn: sales })
    const complaints = await createDuty(owner.browser, 'Quejas', support)
    const { person } = await mine(nuria.browser)
    const own = await updateMine(nuria.browser, person, { responsibilityIds: [closing] })
    expect(own.status).toBe(200)
    const beyond = await updateMine(nuria.browser, own.data.person, {
      responsibilityIds: [closing, complaints],
    })
    expect(beyond.status).toBe(403)
    // Running a department gives nothing over the record that somebody has in another one.
    const pepe = await join('manager', { name: 'Pepe', manages: [sales], worksIn: support })
    const { person: his } = await mine(pepe.browser)
    expect((await updateMine(pepe.browser, his, { responsibilityIds: [closing] })).status).toBe(403)
  })
})

describe('the owner of a record and whoever runs the department', () => {
  it('do not undo what the other one has put right', async () => {
    const { owner, laura, person } = await openCompany()
    const change = { channel: { kind: 'office' as const, value: 'Mesa 4' } }
    const right = (await updateMine(laura.browser, person, change)).data.person
    // The one who runs it had opened it before.
    expect((await updatePerson(owner.browser, person, { jobTitle: 'Ventas' })).status).toBe(409)
    const after = (await updatePerson(owner.browser, right, { jobTitle: 'Ventas' })).data
    const late = await updateMine(laura.browser, right, { schedule: null })
    expect(late).toMatchObject({ status: 409, error: { code: 'conflict' } })
    expect(late.error?.message).toContain('tu ficha')
    expect(await getPerson(laura.browser, person.id)).toMatchObject(comparable(after))
  })
})
/** Who looks at it changes whether the account is seen, and nothing else. */
const comparable = ({ account: _, ...person }: Person) => person

describe('which agents have looked somebody up', () => {
  it('is told to that person, from the latest back, in words and without saying what was asked', async () => {
    const company = await openCompany()
    const { laura, orgId, sales, join } = company
    const pepe = await join('employee', { name: 'Pepe Gil', worksIn: sales })
    const helper = { id: '', name: 'Agente de soporte' }
    helper.id = await test.database.withOrg(orgId, (tx) =>
      addAgent(tx, { name: helper.name, departmentId: sales }),
    )
    await lookUp(company, 'cierre de ventas', { taskId: randomUUID() })
    await lookUp(company, 'comercial', { by: helper })
    await lookUp(company, 'gil')
    await lookUp(company, 'benitez')
    // What it was called then is what stays, also when it is not here any more.
    await test.database.withOrg(orgId, (tx) => tx.delete(agents))

    const { lookups } = await mine(laura.browser)
    expect(lookups.map(({ at: _, ...rest }) => rest)).toEqual([
      { agentName: 'Agente de ventas', taskTitle: null, reason: 'Por tu nombre.' },
      { agentName: 'Agente de soporte', taskTitle: null, reason: 'Por tu puesto.' },
      {
        agentName: 'Agente de ventas',
        taskTitle: null,
        reason: 'Por una responsabilidad que tienes declarada.',
      },
    ])
    const times = lookups.map(({ at }) => at)
    expect(times).toEqual(times.toSorted().toReversed())
    expect((await mine(pepe.browser)).lookups).toHaveLength(1)
  })

  it('is told to nobody else, whatever they run', async () => {
    const company = await openCompany()
    const { laura, owner, sales, join } = company
    const nuria = await join('manager', { name: 'Nuria', manages: [sales], worksIn: sales })
    await lookUp(company, 'benitez')
    expect((await mine(laura.browser)).lookups).toHaveLength(1)
    for (const { browser } of [owner, nuria]) {
      const seen = JSON.stringify([
        await browser.call('getPerson', { params: { personId: laura.personId ?? '' } }),
        await browser.call('listPeople'),
        await browser.call('listAudit'),
        await browser.call('listAudit', { query: { subjectId: laura.personId ?? '' } }),
      ])
      expect(seen).not.toContain(agent.name)
      expect(seen).not.toContain(agent.id)
    }
    expect((await mine(nuria.browser)).lookups).toEqual([])
  })

  it('names the task only for whoever can read it', async () => {
    const company = await openCompany()
    const [open, closed] = [randomUUID(), randomUUID()]
    await lookUp(company, 'benitez', { taskId: open })
    await lookUp(company, 'benitez', { taskId: closed })
    const session = (await company.laura.browser.call('getSession')).data
    const record = await test.database.withOrg(company.orgId, (tx) =>
      readMyRecord(tx, session, {
        departments: listDepartmentCards,
        seats: async () => new Map(),
        // What spec 203 brings: only those that this person can read.
        taskTitles: async (_tx, who, ids) => {
          expect(who).toBe(session)
          expect(ids.toSorted()).toEqual([open, closed].toSorted())
          return new Map([[open, 'Oferta para la panadería']])
        },
      }),
    )
    expect(record.lookups.map(({ taskTitle }) => taskTitle)).toEqual([
      null,
      'Oferta para la panadería',
    ])
  })
})

it('a record that is given to an account is hers from then on, with what agents had looked up', async () => {
  const company = await app.company()
  const { owner, join } = company
  const { data: rosa } = await createPerson(owner.browser, 'Rosa Gil', { jobTitle: 'Técnica' })
  await lookUp(company, 'rosa')
  const account = await join('employee', { name: 'Rosa' })
  await owner.browser.call('updateMember', {
    params: { userId: account.userId },
    body: { role: 'employee', managedDepartmentIds: [], personId: rosa.id },
  })
  const record = await mine(account.browser)
  expect(record.person).toMatchObject({ id: rosa.id, jobTitle: 'Técnica', hasAccount: true })
  expect(record.lookups).toHaveLength(1)
})
