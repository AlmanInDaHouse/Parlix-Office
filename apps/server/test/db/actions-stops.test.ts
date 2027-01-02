import type { HaltScope } from '@office/contracts/api'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { holdStopped } from '../../src/modules/approvals/index.ts'
import { cancelTask } from '../../src/modules/work/manage.ts'
import { composeMail, enqueueOutgoing, wakeOutgoing } from '../../src/outbox/index.ts'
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

describe('what nobody has let', () => {
  const by = { type: 'user', id: '1', label: 'Prueba' } as const
  const at = { decidedAt: new Date() }
  const ended = { decidedBy: { ...by, type: 'system' }, ...at } as const
  const done = { outcome: 'done', carriedOutAt: new Date() } as const
  const holding = (fields: Partial<Parameters<typeof addAction>[1]>) =>
    bench.inCompany(async (tx) => {
      const taskId = await addTask(tx)
      const other = await addAction(tx, { taskId, agentId: support.id })
      const isChanged = fields.status === 'superseded'
      const actionId = await addAction(tx, {
        ...{ taskId, agentId: support.id, ...fields },
        ...(isChanged && { supersededBy: other }),
      })
      return holdStopped(tx, { id: crypto.randomUUID(), actionId })
    })

  it.each<[string, Partial<Parameters<typeof addAction>[1]>]>([
    ['is waiting for somebody', { status: 'pending' }],
    ['was turned down', { status: 'rejected', note: 'No', decidedBy: by, ...at }],
    ['was taken back', { status: 'withdrawn', ...ended }],
    ['has expired', { status: 'expired', ...ended }],
    ['has another one in its place', { status: 'superseded', ...ended }],
    // What leaves is left there in the same transaction that says that it is done.
    ['was approved and nobody has carried out', { status: 'approved', decidedBy: by, ...at }],
    ['was let and nobody has carried out', { status: 'allowed', rule: null }],
  ])('does not leave, whoever put it in the outbox: one that %s', async (_how, fields) => {
    expect(await holding(fields)).toBe('Nadie ha dado permiso para enviarlo.')
  })

  it('and what somebody or the gate has let does', async () => {
    expect(await holding({ status: 'approved', decidedBy: by, ...at, ...done })).toBeNull()
    expect(await holding({ status: 'allowed', rule: null, ...done })).toBeNull()
  })

  it('stays in the outbox with the real worker, and says why', async () => {
    const to = bench.newClient()
    const { taskId, row } = await bench.proposed()
    const message = composeMail({
      to,
      subject: 'Prueba',
      paragraphs: ['Nadie ha visto esto.'],
      closing: '',
    })
    await bench.inCompany((tx) =>
      enqueueOutgoing(tx, `prueba:${row.id}`, message, { actionId: row.id }),
    )
    await expect
      .poll(() => bench.mailOf(row.id))
      .toMatchObject({
        status: 'pending',
        attempts: 0,
        detail: 'Nadie ha dado permiso para enviarlo.',
      })
    expect(bench.inbox(to)).toEqual([])
    await cancelTask(bench.marta, taskId)
  })
})

it('what comes from an agent that is not there any more does not leave, and says why', async () => {
  const why = await bench.inCompany(async (tx) => {
    const taskId = await addTask(tx)
    const done = {
      status: 'allowed',
      rule: null,
      outcome: 'done',
      carriedOutAt: new Date(),
    } as const
    const actionId = await addAction(tx, { taskId, ...done })
    return holdStopped(tx, { id: crypto.randomUUID(), actionId })
  })
  expect(why).toContain('ya no existe')
  // What comes from no agent, like an invitation, has nobody to stop.
  const free = { id: crypto.randomUUID(), actionId: null }
  expect(await bench.inCompany((tx) => holdStopped(tx, free))).toBeNull()
})
