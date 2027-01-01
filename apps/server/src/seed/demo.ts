import { brisaNorteMailbox, type DemoCompany } from '@office/testkit'
import type { Config } from '../config.ts'
import { type Database, ensureOrganization } from '../db/index.ts'
import { agent, agentGrant, agentState } from '../modules/agents/tables.ts'
import { mailbox } from '../modules/comms/tables.ts'
import { readCurrentPlan, savePlan } from '../modules/office/index.ts'
import { department } from '../modules/org/tables.ts'
import { person, personResponsibility, responsibility } from '../modules/people/tables.ts'

/** Loads an example company. Running it again adds what is missing and never undoes anyone's work. */
export async function seedCompany(
  config: Config['database'],
  database: Database,
  company: DemoCompany,
) {
  await ensureOrganization(config, company)
  await database.withOrg(company.id, async (tx) => {
    await tx.insert(department).values(company.departments).onConflictDoNothing()
    await tx.insert(responsibility).values(company.responsibilities).onConflictDoNothing()
    await tx
      .insert(person)
      .values(
        company.people.map(({ responsibilityIds: _, email, ...fields }) => ({
          ...fields,
          channel: { kind: 'mail' as const, value: email },
        })),
      )
      .onConflictDoNothing()
    const duties = company.people.flatMap((p) =>
      p.responsibilityIds.map((responsibilityId) => ({ personId: p.id, responsibilityId })),
    )
    if (duties.length > 0)
      await tx.insert(personResponsibility).values(duties).onConflictDoNothing()
    const added = await tx
      .insert(agent)
      .values(company.agents)
      .onConflictDoNothing()
      .returning({ id: agent.id })
    await tx
      .insert(agentState)
      .values(company.agents.map((a) => ({ agentId: a.id })))
      .onConflictDoNothing()
    // Only for the ones that were not there: a tool that somebody has taken away stays away.
    const grants = added.flatMap(({ id }) => {
      const tools = company.agents.find((a) => a.id === id && !a.orchestrator)?.tools ?? []
      return tools.map((tool) => ({ agentId: id, tool }))
    })
    if (grants.length > 0) await tx.insert(agentGrant).values(grants)
    const reader = company.agents.find(({ tools }) => tools.includes('mail.reply'))
    if (reader) {
      const { id: agentId, departmentId } = reader
      await tx
        .insert(mailbox)
        .values({ address: brisaNorteMailbox, agentId, departmentId })
        .onConflictDoNothing()
    }

    if (!(await readCurrentPlan(tx))) {
      await savePlan(
        tx,
        { plan: company.plan, baseVersion: null, note: 'Planta de ejemplo' },
        {
          actor: { type: 'system', id: null, label: 'Empresa de ejemplo' },
          within: async () => null,
        },
      )
    }
  })
}
