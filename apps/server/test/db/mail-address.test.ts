import { randomUUID } from 'node:crypto'
import type { ToolName } from '@office/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type OrgTx, type Outside, openOutside } from '../../src/db/index.ts'
import { auditLog } from '../../src/modules/audit/tables.ts'
import { openReception } from '../../src/modules/comms/index.ts'
import { mailbox, mailMessage } from '../../src/modules/comms/tables.ts'
import { tasksOfMail } from '../../src/modules/work/index.ts'
import type { InboxPort } from '../../src/ports/inbox.ts'
import { createSimulatedInbox, type SimulatedInbox } from '../../src/ports/simulated-inbox.ts'
import { addAgent } from './agents.ts'
import { openTestApp, type TestApp, type TestCompany } from './app.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

// Where clients write to and who reads it (spec 302): one for each company, and of no other.

let test: TestDatabase
let app: TestApp
let outside: Outside
let company: TestCompany
let agentId: string
let inbox: SimulatedInbox
beforeAll(async () => {
  test = await createTestDatabase()
  app = await openTestApp(test)
  outside = openOutside(test.config)
  company = await app.company()
  agentId = await newAgent('Agente de soporte', ['mail.reply'])
  inbox = createSimulatedInbox()
})
afterAll(async () => {
  await app?.close()
  await outside?.close()
  await test?.destroy()
})

const inCompany = <T>(run: (tx: OrgTx) => Promise<T>, orgId = company.orgId) =>
  test.database.withOrg(orgId, run)
const newAgent = (name: string, tools: ToolName[], { orgId, support } = company) =>
  inCompany((tx) => addAgent(tx, { name, departmentId: support, tools }), orgId)
const newAddress = () => `${randomUUID()}@clientes.example`
const set = (body: { address: string; agentId: string }, { owner } = company) =>
  owner.browser.call('setMailbox', { body })
const boxOf = async () => (await inCompany((tx) => tx.select().from(mailbox)))[0]
const open = (port: InboxPort = inbox) =>
  openReception({
    database: test.database,
    listCompanies: outside.listCompanies,
    inbox: port,
    tasks: tasksOfMail,
  })
const never = new AbortController().signal
const client = { name: 'Inés Vidal', email: 'ines@cliente.example' }
const isIn = async (messageId: string) =>
  (
    await inCompany((tx) =>
      tx.select().from(mailMessage).where(eq(mailMessage.messageId, messageId)),
    )
  ).length === 1

it('there is none until somebody sets it, and everybody can see which one it is', async () => {
  const { browser } = company.owner
  expect((await browser.call('getMailbox')).data).toEqual({ mailbox: null })
  const address = newAddress()
  expect(await set({ address: address.toUpperCase(), agentId })).toMatchObject({
    status: 200,
    data: { mailbox: { address, agentId } },
  })
  const employee = await company.join('employee')
  expect((await employee.browser.call('getMailbox')).data).toEqual({
    mailbox: { address, agentId },
  })
  const entries = await inCompany((tx) =>
    tx.select().from(auditLog).where(eq(auditLog.action, 'mailbox.changed')),
  )
  expect(entries).toMatchObject([
    {
      topic: 'mail',
      text: 'ha puesto la dirección de los clientes',
      details: [
        { label: 'Dirección', value: address },
        { label: 'Quién la lee', value: '«Agente de soporte»' },
      ],
      departmentId: company.support,
    },
  ])
})

it('is set by whoever changes the agents of the whole company, and not by who runs its department', async () => {
  const before = await boxOf()
  for (const role of ['manager', 'employee', 'auditor'] as const) {
    const who = await company.join(role, role === 'manager' ? { manages: [company.support] } : {})
    const answer = await who.browser.call('setMailbox', {
      body: { address: newAddress(), agentId },
    })
    expect(answer.status, role).toBe(403)
  }
  expect(await boxOf()).toEqual(before)
})

it('is read by an agent that can answer', async () => {
  const before = await boxOf()
  const quiet = await newAgent('Agente callado', ['documents.search'])
  const wrong = [
    [quiet, /«Agente callado» no puede usar «Responder a un cliente»/],
    [randomUUID(), /Ese agente no existe/],
    ['no-es-nada', /Ese agente no existe/],
  ] as const
  for (const [id, message] of wrong) {
    expect(await set({ address: newAddress(), agentId: id })).toMatchObject({
      status: 400,
      error: { message: expect.stringMatching(message), issues: [{ path: ['agentId'] }] },
    })
  }
  expect(await boxOf()).toEqual(before)
})

it.each([
  'sin-arroba',
  'una@clientes.example, otra@clientes.example',
  'Clientes <una@clientes.example>',
  'una@clientes.example\nBcc: otra@trampa.example',
  'clientés@clientes.example',
  // The first letter is from another alphabet, and looks the same.
  'аtencion@clientes.example',
])('is one address and nothing else: «%s» is not', async (address) => {
  expect(await set({ address, agentId })).toMatchObject({
    status: 400,
    error: { issues: [{ path: ['address'] }] },
  })
})

it('is of one company: whoever wants that of another is told that it is not free, and no more', async () => {
  const other = await app.company('Empresa secreta')
  const theirs = await newAgent('Agente secreto', ['mail.reply'], other)
  const address = newAddress()
  expect((await set({ address, agentId: theirs }, other)).status).toBe(200)
  const before = await boxOf()
  const answer = await set({ address: address.toUpperCase(), agentId })
  expect(answer).toMatchObject({ status: 409, error: { code: 'conflict' } })
  expect(JSON.stringify(answer.data)).not.toMatch(/secret/i)
  expect(await boxOf()).toEqual(before)
  // Two at once, for the first time in both: one of them gets it.
  const [one, two] = [await app.company('Una'), await app.company('Dos')]
  const wanted = newAddress()
  const both = await Promise.all(
    [one, two].map(async (each) =>
      set({ address: wanted, agentId: await newAgent('Agente', ['mail.reply'], each) }, each),
    ),
  )
  expect(both.map(({ status }) => status).toSorted()).toEqual([200, 409])
})

it('with another agent goes on from where it was, and with another address nothing from before comes in', async () => {
  const address = newAddress()
  await set({ address, agentId })
  const first = await boxOf()
  const other = await newAgent('Otro agente', ['mail.reply'])
  await set({ address, agentId: other })
  expect(await boxOf()).toMatchObject({ agentId: other, since: first?.since })

  // It has had that one for a while: what gets to the next one meanwhile is for somebody else.
  await inCompany((tx) => tx.update(mailbox).set({ since: new Date(Date.now() - 60_000) }))
  const next = newAddress()
  const before = inbox.arrive({ to: next, from: client, at: new Date(Date.now() - 1000) })
  await set({ address: next, agentId })
  await open().look(never)
  expect(await isIn(before)).toBe(false)
  const after = inbox.arrive({ to: next, from: client, at: new Date(Date.now() + 1000) })
  await open().look(never)
  expect(await isIn(after)).toBe(true)
})

it('a mail that gets there just as its address is being set is not lost', async () => {
  const address = newAddress()
  const reception = open({
    ...inbox,
    // Somebody sets it, and a client writes, between looking at which ones there are and at what has come.
    async since(at, signal) {
      if (!isSet) {
        isSet = true
        await set({ address, agentId })
        written = inbox.arrive({ to: address, from: client, at: new Date(Date.now() + 1000) })
      }
      return inbox.since(at, signal)
    },
  })
  let isSet = false
  let written = ''
  inbox.arrive({ to: newAddress(), from: client })
  await reception.look(never)
  // Nobody knew of that address when it was looked at.
  expect(await isIn(written)).toBe(false)
  await reception.look(never)
  expect(await isIn(written)).toBe(true)
})
