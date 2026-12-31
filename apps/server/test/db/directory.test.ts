import { randomUUID } from 'node:crypto'
import { TOOLS } from '@office/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { listDepartmentCards } from '../../src/modules/org/index.ts'
import { findInDirectory } from '../../src/modules/people/index.ts'
import { personLookup } from '../../src/modules/people/tables.ts'
import { openTestApp, type TestApp, type TestCompany } from './app.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { createDuty, createPerson } from './people.ts'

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

const agent = { id: randomUUID(), name: 'Orquestador' }
const taskId = randomUUID()
const find = ({ orgId }: Pick<TestCompany, 'orgId'>, query: string) =>
  test.database.withOrg(orgId, async (tx) => {
    const departments = await listDepartmentCards(tx)
    return findInDirectory(tx, { agent, taskId, departments }, { query })
  })
const namesFor = async (company: TestCompany, query: string) =>
  (await find(company, query)).output.people.map(({ name }) => name)
const lookups = ({ orgId }: Pick<TestCompany, 'orgId'>) =>
  test.database.withOrg(orgId, (tx) => tx.select().from(personLookup).orderBy(personLookup.at))

/** Laura closes sales, Ángel sells too, Nuria is in support and nobody knows anything of Zoe. */
async function openCompany(name?: string) {
  const company = await app.company(name)
  const { owner, sales, support } = company
  const [closing, offers, complaints] = [
    await createDuty(owner.browser, 'Cierre de ventas', sales),
    await createDuty(owner.browser, 'Seguimiento de ofertas', sales),
    await createDuty(owner.browser, 'Reclamaciones', support),
  ]
  const add = async (
    ...args: Parameters<typeof createPerson> extends [unknown, ...infer R] ? R : never
  ) => (await createPerson(owner.browser, ...args)).data
  const people = {
    laura: await add('Laura Benítez', {
      jobTitle: 'Comercial',
      departmentId: sales,
      responsibilityIds: [offers, closing],
      schedule: {
        timezone: 'Europe/Madrid',
        days: [1, 2, 3, 4, 5].map((day) => ({ day, from: '08:00', to: '15:00' })),
      },
      channel: { kind: 'mail', value: 'laura@taller-sur.example' },
    }),
    angel: await add('Ángel Soto', { jobTitle: 'Comercial', departmentId: sales }),
    nuria: await add('Nuria Campos', {
      jobTitle: 'Jefa de soporte',
      departmentId: support,
      responsibilityIds: [complaints],
    }),
    zoe: await add('Zoe Ruiz'),
  }
  return { ...company, ...people }
}

describe('what an agent finds in the directory', () => {
  it('is who has it declared, however it is asked', async () => {
    const company = await openCompany()
    for (const query of [
      'cierre de ventas',
      'CIERRE VENTAS',
      '¿Quién cierra las ventas?',
      'venta, cierre',
    ]) {
      expect(await namesFor(company, query), query).toEqual(['Laura Benítez'])
    }
    for (const query of ['reclamacion', 'reclamación', 'una reclamación de un cliente']) {
      expect(await namesFor(company, query), query).toEqual(['Nuria Campos'])
    }
    expect(await namesFor(company, 'angel')).toEqual(['Ángel Soto'])
    expect(await namesFor(company, 'benitez')).toEqual(['Laura Benítez'])
    expect(await namesFor(company, 'comercial')).toEqual(['Ángel Soto', 'Laura Benítez'])
  })

  it('goes from what is declared to who is only next to it, when nobody has all of it', async () => {
    const company = await openCompany()
    // «Encarga» says nothing of anybody. In the department of sales there are two.
    expect(await namesFor(company, 'quién se encarga de ventas')).toEqual([
      'Laura Benítez',
      'Ángel Soto',
    ])
  })

  it('is what the contract says and nothing else, in words', async () => {
    const company = await openCompany()
    const { output, dataUsed } = await find(company, 'cierre de ventas')
    expect(TOOLS['directory.find'].output.parse(output)).toEqual({
      people: [
        {
          personId: company.laura.id,
          name: 'Laura Benítez',
          jobTitle: 'Comercial',
          department: 'Ventas',
          responsibilities: ['Cierre de ventas', 'Seguimiento de ofertas'],
          schedule: 'de lunes a viernes, de 08:00 a 15:00 (Europe/Madrid)',
          channel: 'correo: laura@taller-sur.example',
        },
      ],
    })
    expect(dataUsed).toEqual([
      {
        kind: 'person',
        id: company.laura.id,
        label: 'Laura Benítez',
        sensitivity: 'internal',
        trusted: true,
      },
    ])
    const { output: none } = await find(company, 'zoe')
    expect(none.people).toEqual([
      {
        personId: company.zoe.id,
        name: 'Zoe Ruiz',
        jobTitle: null,
        department: null,
        responsibilities: [],
        schedule: null,
        channel: null,
      },
    ])
  })

  it('is nobody when nobody has to do with it, or when it only asks', async () => {
    const company = await openCompany()
    expect(await namesFor(company, 'calderas')).toEqual([])
    expect(await namesFor(company, 'quién de los')).toEqual([])
    expect(await lookups(company)).toEqual([])
  })

  it('is never somebody from another company', async () => {
    const [ours, theirs] = [await openCompany('Nuestra'), await openCompany('Otra')]
    const { output } = await find(ours, 'cierre de ventas')
    expect(output.people.map(({ personId }) => personId)).toEqual([ours.laura.id])
    expect(await lookups(theirs)).toEqual([])
  })

  it('is ten people at most, and by name when they all have the same to do with it', async () => {
    const { orgId, owner, sales } = await app.company()
    for (let i = 21; i > 8; i--) {
      const name = `Persona ${String(i).padStart(2, '0')}`
      await createPerson(owner.browser, name, { departmentId: sales })
    }
    const { output } = await find({ orgId }, 'ventas')
    expect(output.people.map(({ name }) => name.slice(-2))).toEqual([
      '09',
      '10',
      '11',
      '12',
      '13',
      '14',
      '15',
      '16',
      '17',
      '18',
    ])
    // Only of those it has been told about.
    expect(await lookups({ orgId })).toHaveLength(10)
  })
})

describe('what is kept of each time that an agent looks somebody up', () => {
  it('is which agent, for which task, when and through what; never what was asked', async () => {
    const company = await openCompany()
    await find(company, 'cierre de ventas secretas')
    await find(company, 'soporte jefa')
    await find(company, 'zoe')
    const kept = await lookups(company)
    expect(kept.map(({ personId, foundBy }) => [personId, foundBy])).toEqual(
      expect.arrayContaining([
        [company.laura.id, 'responsibility'],
        [company.nuria.id, 'job_title'],
        [company.zoe.id, 'name'],
      ]),
    )
    for (const one of kept) {
      expect(one).toMatchObject({ agentId: agent.id, agentName: 'Orquestador', taskId })
      expect(Math.abs(Date.now() - one.at.getTime())).toBeLessThan(60_000)
    }
    expect(JSON.stringify(kept)).not.toMatch(/secret|cierre/i)
  })

  it('goes with the answer: if the work is undone, nobody has looked at anything', async () => {
    const company = await openCompany()
    const failing = test.database.withOrg(company.orgId, async (tx) => {
      const departments = await listDepartmentCards(tx)
      const { output } = await findInDirectory(
        tx,
        { agent, taskId: null, departments },
        { query: 'ventas' },
      )
      expect(output.people).not.toEqual([])
      throw new Error('falla después')
    })
    await expect(failing).rejects.toThrow('falla después')
    expect(await lookups(company)).toEqual([])
  })

  it('cannot be changed nor deleted by the server, and goes away with the record', async () => {
    const company = await openCompany()
    await find(company, 'zoe')
    const app = await test.connect('app')
    for (const change of [
      "UPDATE person_lookup SET agent_name = 'Otro'",
      'DELETE FROM person_lookup',
    ]) {
      await expect(app.query(change)).rejects.toMatchObject({ code: '42501' })
    }
    await company.owner.browser.call('deletePerson', { params: { personId: company.zoe.id } })
    expect(await lookups(company)).toEqual([])
  })
})
