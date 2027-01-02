import type { EventActor } from '@office/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { OrgTx } from '../../src/db/index.ts'
import { action } from '../../src/modules/approvals/tables.ts'
import { department } from '../../src/modules/org/tables.ts'
import { addAction } from './actions.ts'
import { type AgentCompany, agentCompany } from './agents.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { addTask } from './work.ts'

// What the database does not let happen to an action, whatever the code that writes in it says (spec 301).

let test: TestDatabase
let us: AgentCompany
let taskId: string
beforeAll(async () => {
  test = await createTestDatabase()
  us = await agentCompany(test)
  taskId = await us.inCompany((tx) => addTask(tx))
})
afterAll(() => test?.destroy())

const NOT_ALLOWED = '42501'
/** What Postgres says no with, or null when it does not mind. */
const refusal = (work: (tx: OrgTx) => Promise<unknown>) =>
  us.inCompany(work).then(
    () => null,
    (error: Error) => {
      const { constraint, code } = error.cause as { constraint?: string; code?: string }
      return constraint ?? code
    },
  )
type Fields = Partial<typeof action.$inferInsert>
/** What it says to changing one that waits for somebody, or another one. */
const changing = async (fields: Fields, before: Fields = {}) => {
  const id = await us.inCompany((tx) => addAction(tx, { taskId, ...before }))
  return refusal((tx) => tx.update(action).set(fields).where(eq(action.id, id)))
}

const marta: EventActor = { type: 'user', id: 'u-1', label: 'Marta' }
const agent: EventActor = { type: 'agent', id: 'a-1', label: 'Orquestador' }
const parlix: EventActor = { type: 'system', id: null, label: 'Parlix Office' }
const at = { decidedAt: new Date() }
const approved = { status: 'approved', decidedBy: marta, ...at } as const

it('is decided by a person, and never by an agent', async () => {
  expect(await changing(approved)).toBeNull()
  const nobody = 'action_is_decided_by_a_person'
  const typeless = { id: 'u-1', label: 'Marta' } as unknown as EventActor
  for (const decidedBy of [agent, parlix, typeless, null]) {
    expect(await changing({ ...approved, decidedBy }), `${decidedBy?.type}`).toBe(nobody)
    const rejected = { status: 'rejected', note: 'No', decidedBy, ...at } as const
    expect(await changing(rejected), `${decidedBy?.type}`).toBe(nobody)
  }
  // Nor is it an agent that takes it away.
  expect(await changing({ status: 'expired', decidedBy: agent, ...at })).toBe(nobody)
  expect(await changing({ status: 'withdrawn', decidedBy: agent, ...at })).toBe(nobody)
  expect(await changing({ status: 'expired', decidedBy: parlix, ...at })).toBeNull()
  // Nor does one that is waiting say who will.
  expect(await changing({ decidedBy: marta, ...at })).toBe(nobody)
})

describe('nothing is carried out', () => {
  const done = { outcome: 'done', carriedOutAt: new Date() } as const

  it('without somebody or the gate having let it', async () => {
    const closed = { decidedBy: parlix, ...at }
    for (const before of [
      { status: 'pending' },
      { status: 'rejected', note: 'No', decidedBy: marta, ...at },
      { status: 'expired', ...closed },
      { status: 'withdrawn', ...closed },
    ] as const) {
      expect(await changing(done, before), before.status).toBe('action_is_carried_out_if_let')
    }
    expect(await changing(done, approved)).toBeNull()
    expect(await changing(done, { status: 'allowed', rule: null })).toBeNull()
  })

  it('as allowed when a rule asks for a person, nor can the rule be taken away', async () => {
    expect(await changing({ status: 'allowed' })).toBe('action_asks_when_a_rule_says_so')
    expect(await changing({ status: 'allowed', rule: null })).toBe(NOT_ALLOWED)
  })

  it('that was approved too late', async () => {
    const expiresAt = new Date(at.decidedAt.getTime() - 1000)
    expect(await changing(approved, { expiresAt })).toBe('action_is_approved_in_time')
    expect(await changing({ expiresAt: new Date() })).toBe(NOT_ALLOWED)
  })

  it('in any other way than as it was asked', async () => {
    const others: Fields[] = [
      { args: { body: 'Otra cosa' } },
      { resolved: { to: 'otro@cliente.example' } },
      { contentHash: '1'.repeat(64) },
      { tool: 'otra' },
      { effect: 'spend' },
      { dataUsed: [] },
      { reason: 'Otro' },
      { recipient: 'otro' },
      { agentId: us.seller },
      { departmentId: us.sales },
    ]
    for (const fields of others) {
      expect(await changing(fields), Object.keys(fields)[0]).toBe(NOT_ALLOWED)
    }
    expect(await refusal((tx) => tx.delete(action))).toBe(NOT_ALLOWED)
  })
})

describe('what is decided stays as it was decided', () => {
  const ended = { decidedBy: parlix, ...at }
  const rejected = { status: 'rejected', note: 'No', decidedBy: marta, ...at } as const
  const STAYS = 'action_stays_decided'

  it.each<[string, Fields]>([
    ['turned down', rejected],
    ['expired', { status: 'expired', ...ended }],
    ['taken back', { status: 'withdrawn', ...ended }],
  ])('and nobody approves what was %s', async (_how, before) => {
    expect(await changing({ ...approved, note: null }, before)).toBe(STAYS)
    expect(
      await changing({ status: 'pending', decidedBy: null, decidedAt: null, note: null }, before),
    ).toBe(STAYS)
    expect(
      await changing({ status: 'withdrawn', ...ended, note: null, decidedAt: new Date(0) }, before),
    ).toBe(STAYS)
  })

  it('nor what has another one in its place', async () => {
    const other = await us.inCompany((tx) => addAction(tx, { taskId }))
    const before = { status: 'superseded', supersededBy: other, ...ended } as const
    expect(await changing({ ...approved, supersededBy: null }, before)).toBe(STAYS)
    const another = await us.inCompany((tx) => addAction(tx, { taskId }))
    expect(await changing({ supersededBy: another }, before)).toBe(STAYS)
  })

  it('nor does anybody turn down what was approved, or say that it was somebody else', async () => {
    expect(await changing({ ...rejected }, approved)).toBe(STAYS)
    expect(await changing({ status: 'expired', ...ended }, approved)).toBe(STAYS)
    expect(await changing({ decidedBy: { ...marta, id: 'u-2', label: 'Otra' } }, approved)).toBe(
      STAYS,
    )
    expect(await changing({ decidedAt: new Date(at.decidedAt.getTime() - 5000) }, approved)).toBe(
      STAYS,
    )
    expect(await changing({ note: 'Otra nota' }, approved)).toBe(STAYS)
    const allowed = { status: 'allowed', rule: null } as const
    expect(await changing({ status: 'expired', ...ended }, allowed)).toBe(STAYS)
  })

  it('but what was let can still be taken back, or be changed for another one', async () => {
    const other = await us.inCompany((tx) => addAction(tx, { taskId }))
    for (const before of [approved, { status: 'allowed', rule: null }] as const) {
      expect(await changing({ status: 'withdrawn', ...ended }, before)).toBeNull()
      expect(
        await changing({ status: 'superseded', supersededBy: other, ...ended }, before),
      ).toBeNull()
    }
  })
})

it('says why it was turned down, why it failed and what took its place', async () => {
  const rejected = { status: 'rejected', decidedBy: marta, ...at } as const
  expect(await changing(rejected)).toBe('action_is_rejected_with_a_reason')
  expect(await changing({ outcome: 'failed', carriedOutAt: new Date() }, approved)).toBe(
    'action_says_why_it_failed',
  )
  expect(await changing({ outcome: 'done' }, approved)).toBe('action_is_carried_out_with_a_date')
  const superseded = { status: 'superseded', decidedBy: parlix, ...at } as const
  expect(await changing(superseded)).toBe('action_says_what_took_its_place')
  const other = await us.inCompany((tx) => addAction(tx, { taskId }))
  expect(await changing({ ...superseded, supersededBy: other })).toBeNull()
})

it('goes to whoever decides for everybody when its department is not there any more', async () => {
  const departmentId = crypto.randomUUID()
  const id = await us.inCompany(async (tx) => {
    await tx.insert(department).values({ id: departmentId, name: 'Obras', color: '#335577' })
    const added = await addAction(tx, { taskId, departmentId })
    await tx.delete(department).where(eq(department.id, departmentId))
    return added
  })
  const [row] = await us.inCompany((tx) => tx.select().from(action).where(eq(action.id, id)))
  expect(row?.departmentId).toBeNull()
})
