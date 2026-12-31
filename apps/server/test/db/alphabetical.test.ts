import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { department } from '../../src/modules/org/tables.ts'
import { addAgent } from './agents.ts'
import { createRecord, openTestApp, type TestApp, type TestCompany } from './app.ts'
import { addDocuments } from './documents.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

// People look for a name where a dictionary would have it. By its bytes, «Ángel» goes after «Zoe».

let test: TestDatabase
let app: TestApp
let company: TestCompany
/** As they are looked for, and with the accents and the capitals where it is easiest to get it wrong. */
const NAMES = ['alba', 'Ángel', 'Berta', 'nube', 'Ñu', 'Oca', 'Zoe']
beforeAll(async () => {
  test = await createTestDatabase()
  app = await openTestApp(test)
  company = await app.company()
  const { orgId, sales, join } = company
  // From the last to the first, so that the order in which they are saved is of no help.
  for (const name of NAMES.toReversed()) {
    await join('employee', { name })
    await createRecord(test, orgId, name)
    await test.database.withOrg(orgId, async (tx) => {
      await tx.insert(department).values({ id: randomUUID(), name, color: '#112233' })
      await addAgent(tx, { name, departmentId: sales })
      await addDocuments(tx, [{ title: name, text: 'Instalar un split.' }])
    })
  }
})
afterAll(async () => {
  await app?.close()
  await test?.destroy()
})

const ours = (names: string[]) => names.filter((name) => NAMES.includes(name))

it.each([
  ['departments', async () => (await snapshot()).departments.map(({ name }) => name)],
  ['records', async () => (await snapshot()).people.map(({ name }) => name)],
  ['accounts', async () => (await call('listMembers')).data.members.map(({ name }) => name)],
  ['agents', async () => (await call('listAgents')).data.agents.map(({ name }) => name)],
  ['documents', async () => (await documents()).map(({ title }) => title)],
  ['documents found', async () => (await documents('split')).map(({ title }) => title)],
])('%s come in the order in which people look for them', async (_what, list) => {
  expect(ours(await list())).toEqual(NAMES)
})

const call = <E extends 'listMembers' | 'listAgents' | 'getSnapshot'>(name: E) =>
  company.owner.browser.call(name)
const snapshot = async () => (await call('getSnapshot')).data
const documents = async (q?: string) =>
  (await company.owner.browser.call('listDocuments', { query: { ...(q && { q }) } })).data.documents
