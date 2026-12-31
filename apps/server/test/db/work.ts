import { randomUUID } from 'node:crypto'
import {
  applyOfficeEvent,
  type OfficeEvent,
  type OfficeEventOf,
  type StructuredTurn,
} from '@office/contracts'
import type { AgentLive, Role } from '@office/contracts/api'
import { brisaNorte } from '@office/testkit'
import type { SimulatedTurn } from '@office/testkit/model'
import { asc, eq } from 'drizzle-orm'
import { expect } from 'vitest'
import type { Database, OrgTx } from '../../src/db/index.ts'
import { readEvents } from '../../src/events/index.ts'
import { type OrgContext, toOrgContext } from '../../src/http/context.ts'
import { listAgentsLive } from '../../src/modules/agents/index.ts'
import { grantsFor } from '../../src/modules/org/grants.ts'
import { task, taskStep } from '../../src/modules/work/tables.ts'

/** A task as the database keeps it, without going through any route. */
export async function addTask(tx: OrgTx, fields: Partial<typeof task.$inferInsert> = {}) {
  const id = fields.id ?? randomUUID()
  await tx.insert(task).values({
    title: 'Prueba',
    request: 'Prueba',
    trusted: true,
    origin: 'person',
    requestedBy: { type: 'system', id: null, label: 'Prueba' },
    budgetUsd: 0.25,
    runId: id,
    ...fields,
    id,
  })
  return id
}

/** A step of a task, or of a new one. Without anything else, one that is waiting for its turn. */
export async function addStep(tx: OrgTx, fields: Partial<typeof taskStep.$inferInsert> = {}) {
  const id = fields.id ?? randomUUID()
  const taskId = fields.taskId ?? (await addTask(tx))
  await tx
    .insert(taskStep)
    .values({ index: 0, kind: 'work', status: 'waiting', title: 'Prueba', ...fields, id, taskId })
  return id
}

/** Which call of which turn it is, whoever makes it: made twice, it says the same twice. */
export function callOf({ parts, output, used }: SimulatedTurn) {
  const matter = parts.find(({ kind }) => kind === 'task')?.sourceId
  return [matter, output ?? 'work', parts.length, used.length].join(' ')
}
export const isCallOf = (call: string, taskId: string, output: StructuredTurn | 'work') =>
  call.startsWith(`${taskId} ${output} `)

/** Somebody of the example company, as a request brings them. */
export function personIn(
  database: Database,
  name: string,
  role: Role,
  { manages = [], userId = randomUUID() }: { manages?: string[]; userId?: string } = {},
): OrgContext {
  const { id: orgId, name: company } = brisaNorte
  const record = brisaNorte.people.find((person) => person.name === name)
  const organization = { id: orgId, name: company, slug: orgId }
  const context: OrgContext = toOrgContext(
    database,
    orgId,
    {
      user: { id: userId, name, email: `${userId}@prueba.example` },
      organization,
      organizations: [organization],
      role,
      personId: record?.id ?? null,
      grants: grantsFor({
        role,
        managedDepartmentIds: manages,
        ownDepartmentId: record?.departmentId ?? null,
      }),
      models: 'simulated',
    },
    async () => context,
  )
  return context
}

export const agentCalled = (name: string) => {
  const found = brisaNorte.agents.find((agent) => agent.name === name)
  if (!found) throw new Error(`No hay ningún ${name}`)
  return found
}
export const dutyCalled = (name: string) => {
  const found = brisaNorte.responsibilities.find((duty) => duty.name === name)
  if (!found) throw new Error(`Nadie se encarga de ${name}`)
  return found
}
export const orchestrator = brisaNorte.agents.find((agent) => agent.orchestrator) ?? {
  id: '',
  name: '',
}

export const stepsOf = (database: Database, orgId: string, taskId: string) =>
  database.withOrg(orgId, (tx) =>
    tx.select().from(taskStep).where(eq(taskStep.taskId, taskId)).orderBy(asc(taskStep.index)),
  )
export const statusOf = async (database: Database, orgId: string, taskId: string) => {
  const [row] = await database.withOrg(orgId, (tx) =>
    tx.select({ status: task.status }).from(task).where(eq(task.id, taskId)),
  )
  return row?.status
}

export async function eventsOf(database: Database, orgId: string): Promise<OfficeEvent[]> {
  const all: OfficeEvent[] = []
  for (;;) {
    const after = all.at(-1)?.seq ?? 0
    const page = await database.withOrg(orgId, (tx) => readEvents(tx, { after, limit: 500 }))
    if (page.length === 0) return all
    all.push(...page)
  }
}
export const isStep = (event: OfficeEvent): event is OfficeEventOf<'task.step'> =>
  event.type === 'task.step'

/** Everything that has happened, applied to how the office was, gives how it is now. */
export async function expectEventsTellItAll(
  database: Database,
  orgId: string,
  before: readonly AgentLive[],
  from = 0,
) {
  const events = (await eventsOf(database, orgId)).filter(({ seq }) => seq > from)
  const told = events.reduce(applyOfficeEvent, before)
  const now = await database.withOrg(orgId, listAgentsLive)
  // Each writes down its own clock: a thousandth of a second between one and the other.
  const undated = (agents: readonly AgentLive[]) => agents.map(({ since: _, ...agent }) => agent)
  expect(undated(told)).toEqual(undated(now))
}
