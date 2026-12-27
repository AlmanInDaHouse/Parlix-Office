import { ORCHESTRATOR_TOOLS } from '@office/contracts'
import { brisaNorte } from '@office/testkit'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readAgents } from '../../src/modules/agents/agents.ts'
import { createOrchestrator } from '../../src/modules/agents/index.ts'
import { agent, agentGrant } from '../../src/modules/agents/tables.ts'
import { seedCompany } from '../../src/seed/demo.ts'
import { openTestApp, type TestApp } from './app.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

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

describe('a new company', () => {
  it('starts with its orchestrator, at its desk and knowing what it is for', async () => {
    const { browser } = await app.signedIn()
    const { data: session } = await browser.call('createOrganization', { body: { name: 'Nueva' } })
    const { data } = await browser.call('listAgents')
    expect(data.agents).toMatchObject([
      {
        name: 'Orquestador',
        orchestrator: true,
        departmentId: null,
        instructions: expect.stringContaining('qué departamento lo hace'),
        tools: ORCHESTRATOR_TOOLS,
        effective: {
          autonomy: 'supervised',
          perTaskUsd: 0.25,
          perDayUsd: 2,
          tools: ORCHESTRATOR_TOOLS,
        },
      },
    ])
    const { data: office } = await browser.call('getSnapshot')
    expect(office.agents).toMatchObject([
      { agentId: data.agents[0]?.id, state: 'idle', halted: false },
    ])

    // One and only one, whoever tries (R12).
    const orgId = session.organization?.id ?? ''
    await expect(test.database.withOrg(orgId, createOrchestrator)).rejects.toThrow()
    expect((await browser.call('listAgents')).data.agents).toHaveLength(1)
  })
})

describe('the example company', () => {
  const inCompany = <T>(run: Parameters<typeof test.database.withOrg<T>>[1]) =>
    test.database.withOrg(brisaNorte.id, run)
  const seed = () => seedCompany(test.config, test.database, brisaNorte)
  const toolsNow = async () =>
    new Map((await inCompany((tx) => readAgents(tx))).map(({ name, tools }) => [name, tools]))

  it('gives each agent the tools it needs, and seeding again undoes the work of nobody', async () => {
    await seed()
    const given = await toolsNow()
    expect(given.size).toBe(brisaNorte.agents.length)
    for (const { name, orchestrator, tools } of brisaNorte.agents) {
      const expected = orchestrator ? ORCHESTRATOR_TOOLS : tools
      expect(given.get(name)?.toSorted(), name).toEqual([...expected].toSorted())
    }

    // Somebody takes one away from an agent and deletes another one.
    const [changed, deleted] = brisaNorte.agents.filter(({ orchestrator }) => !orchestrator)
    if (!changed || !deleted) throw new Error('Faltan agentes de ejemplo')
    await inCompany(async (tx) => {
      await tx.delete(agentGrant).where(eq(agentGrant.agentId, changed.id))
      await tx.delete(agent).where(eq(agent.id, deleted.id))
    })
    await seed()
    const again = await toolsNow()
    expect(again.get(changed.name)).toEqual([])
    expect(again.get(deleted.name)).toEqual(given.get(deleted.name))
  })
})
