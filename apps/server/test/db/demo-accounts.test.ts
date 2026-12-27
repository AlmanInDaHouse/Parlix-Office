import { Permission } from '@office/contracts/api'
import { brisaNorte } from '@office/testkit'
import { hashPassword } from 'better-auth/crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { account, member, user } from '../../src/accounts/tables.ts'
import { seedCompany } from '../../src/seed/demo.ts'
import { DEMO_PASSWORD, seedDemoAccounts } from '../../src/seed/demo-accounts.ts'
import { openTestApp, type TestApp } from './app.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let test: TestDatabase
let app: TestApp
beforeAll(async () => {
  test = await createTestDatabase()
  app = await openTestApp(test)
  await seedCompany(test.config, test.database, brisaNorte)
  await seedDemoAccounts(test.config, test.accounts)
})
afterAll(async () => {
  await app?.close()
  await test?.destroy()
})

const recordOf = (name: string) => {
  const found = brisaNorte.people.find((person) => person.name.startsWith(name))
  if (!found) throw new Error(`No hay ninguna ficha de ${name}`)
  return found.id
}
const departmentOf = (name: string) => {
  const found = brisaNorte.departments.find((department) => department.name === name)
  if (!found) throw new Error(`No existe el departamento ${name}`)
  return found.id
}
const address = (name: string) => `${name}@brisanorte.example`

async function enter(email: string, password = DEMO_PASSWORD) {
  const browser = app.browser()
  const { status } = await browser.signIn(email, password)
  return { browser, status }
}
const sessionOf = async (name: string) => {
  const { browser, status } = await enter(address(name))
  expect(status, name).toBe(200)
  return (await browser.call('getSession')).data
}

describe('the accounts of the example company', () => {
  it('let in the owner, who can do everything', async () => {
    const session = await sessionOf('marta.quiroga')
    expect(session).toMatchObject({
      user: { name: 'Marta Quiroga' },
      organization: { id: brisaNorte.id },
      role: 'owner',
      personId: recordOf('Marta'),
    })
    expect(session.grants.map(({ permission }) => permission).toSorted()).toEqual(
      Permission.options.toSorted(),
    )
    expect(session.grants.every(({ departmentIds }) => departmentIds === null)).toBe(true)
  })

  it('let in Laura, who talks to the agents of her department and reads its work', async () => {
    const departmentIds = [departmentOf('Marketing y ventas')]
    expect(await sessionOf('laura.benitez')).toMatchObject({
      role: 'employee',
      personId: recordOf('Laura'),
      grants: [
        { permission: 'agents.chat', departmentIds },
        { permission: 'work.read', departmentIds },
      ],
    })
  })

  it('let in Nuria, who runs customer care and nothing else, and can ask the orchestrator', async () => {
    const session = await sessionOf('nuria.campos')
    expect(session).toMatchObject({ role: 'manager', personId: recordOf('Nuria') })
    expect(session.grants.length).toBeGreaterThan(5)
    for (const { permission, departmentIds } of session.grants) {
      expect(departmentIds, permission).toEqual(
        permission === 'tasks.request' ? null : [departmentOf('Atención al cliente')],
      )
    }
  })

  it('let in an auditor, who only reads and has no record', async () => {
    expect(await sessionOf('irene.vidal')).toMatchObject({
      role: 'auditor',
      personId: null,
      grants: [
        { permission: 'audit.read', departmentIds: null },
        { permission: 'work.read', departmentIds: null },
      ],
    })
  })

  it('are added when they are missing, and loading them again undoes nothing', async () => {
    const { browser } = await enter(address('marta.quiroga'))
    const { data } = await browser.call('listMembers')
    const [laura, nuria] = ['laura.benitez', 'nuria.campos'].map(
      (name) => data.members.find(({ email }) => email === address(name))?.userId ?? '',
    )
    const removed = await browser.call('removeMember', { params: { userId: laura ?? '' } })
    expect(removed.status).toBe(200)
    await test.accounts.db
      .update(account)
      .set({ password: await hashPassword('la-ha-cambiado-ella') })
      .where(eq(account.userId, nuria ?? ''))

    await seedDemoAccounts(test.config, test.accounts)
    expect(await test.accounts.db.$count(user)).toBe(4)
    expect(await test.accounts.db.$count(member), 'Laura sigue fuera').toBe(3)
    expect((await enter(address('nuria.campos'))).status).toBe(401)
    expect((await enter(address('nuria.campos'), 'la-ha-cambiado-ella')).status).toBe(200)
  })

  it('stay on this computer: everybody knows the password', async () => {
    const away = { ...test.config, host: 'db.empresa.example' }
    await expect(seedDemoAccounts(away, test.accounts)).rejects.toThrow('db.empresa.example')
  })
})
