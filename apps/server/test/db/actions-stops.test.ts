import type { HaltScope } from '@office/contracts/api'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { holdStopped } from '../../src/modules/approvals/index.ts'
import { wakeOutgoing } from '../../src/outbox/index.ts'
import { type ActionBench, home, openActionBench, support } from './action-bench.ts'
import { addAction } from './actions.ts'
import { addTask, agentCalled } from './work.ts'

// Somebody stops an agent when what it was let do is already on its way out (spec 301). It does not leave, and it
// does when it is let go.

let bench: ActionBench
beforeAll(async () => {
  bench = await openActionBench()
})
beforeEach(() => bench.reset())
afterAll(() => bench?.close())

const POSTPONED = { outcome: 'postponed', reason: 'Ahora no lo aceptan.' } as const
const STOPPED = { status: 'pending', detail: 'El agente está parado.' }

const scopes: [string, HaltScope][] = [
  ['the agent', { type: 'agent', id: support.id }],
  ['its department', { type: 'department', id: home }],
  ['the company', { type: 'organization' }],
]

describe.each(scopes)('when somebody stops %s', (_what, scope) => {
  it('what was approved and is waiting to be sent does not leave until it is let go', async () => {
    const to = bench.newClient()
    bench.mail.plan(to, POSTPONED)
    const { taskId, row } = await bench.proposed()
    await bench.decide(row)
    await bench.until(taskId, 'done')
    await expect.poll(() => bench.mailOf(row.id)).toMatchObject({ status: 'pending', attempts: 1 })

    await bench.halt(true, scope)
    await bench.admin.query('UPDATE outbox SET not_before = NULL WHERE action_id = $1', [row.id])
    await bench.inCompany(wakeOutgoing)
    await expect.poll(() => bench.mailOf(row.id)).toMatchObject({ ...STOPPED, attempts: 1 })
    expect(bench.inbox(to)).toEqual([])

    await bench.halt(false, scope)
    await expect.poll(() => bench.mailOf(row.id)).toMatchObject({ status: 'sent', detail: null })
    expect(bench.inbox(to)).toHaveLength(1)
  })

  it('what is already being sent does not get to leave, and does later, once', async () => {
    const to = bench.newClient()
    const slow = bench.slowly(to)
    const { taskId, row } = await bench.proposed()
    await bench.decide(row)
    await slow.begun
    await bench.halt(true, scope)
    slow.end()
    await expect.poll(() => bench.mailOf(row.id)).toMatchObject({ ...STOPPED, attempts: 0 })
    expect(bench.inbox(to)).toEqual([])
    await bench.halt(false, scope)
    await expect.poll(() => bench.mailOf(row.id)).toMatchObject({ status: 'sent', attempts: 1 })
    expect(bench.inbox(to)).toHaveLength(1)
    await bench.until(taskId, 'done')
  })
})

it('another one that nobody has stopped goes on sending', async () => {
  const to = bench.newClient()
  const other = { type: 'agent', id: agentCalled('Agente de administración').id } as const
  await bench.halt(true, other)
  const { taskId, row } = await bench.proposed()
  await bench.decide(row)
  await bench.until(taskId, 'done')
  await expect.poll(() => bench.mailOf(row.id)).toMatchObject({ status: 'sent' })
  expect(bench.inbox(to)).toHaveLength(1)
  await bench.halt(false, other)
})

it('what comes from an agent that is not there any more does not leave, and says why', async () => {
  const why = await bench.inCompany(async (tx) => {
    const taskId = await addTask(tx)
    const actionId = await addAction(tx, { taskId })
    return holdStopped(tx, { id: crypto.randomUUID(), actionId })
  })
  expect(why).toContain('ya no existe')
  // What comes from no agent, like an invitation, has nobody to stop.
  const free = { id: crypto.randomUUID(), actionId: null }
  expect(await bench.inCompany((tx) => holdStopped(tx, free))).toBeNull()
})
