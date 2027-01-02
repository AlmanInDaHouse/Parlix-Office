import type { JsonValue } from '@office/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { OrgContext } from '../../src/http/context.ts'
import { agentGrant } from '../../src/modules/agents/tables.ts'
import { readApproval, reviseApproval } from '../../src/modules/approvals/index.ts'
import type { ActionRow } from '../../src/modules/approvals/tables.ts'
import { tasksOfActions } from '../../src/modules/work/index.ts'
import { cancelTask } from '../../src/modules/work/manage.ts'
import { type ActionBench, home, openActionBench, support } from './action-bench.ts'
import { untilWaiting } from './waiting.ts'
import { personIn } from './work.ts'

// Somebody changes what an agent was going to write to a client (spec 301). What had been asked for is over and
// there is another one in its place, which has to be approved like any other.

let bench: ActionBench
beforeAll(async () => {
  bench = await openActionBench()
})
beforeEach(() => bench.reset())
afterAll(() => bench?.close())

const BETTER = { body: 'Hola, Inés. Te llamo mañana.' }
const revise = (
  { id, contentHash }: Pick<ActionRow, 'id' | 'contentHash'>,
  args: Parameters<typeof reviseApproval>[2]['args'] = BETTER,
  by: OrgContext = bench.marta,
) =>
  reviseApproval(by, id, { contentHash, args }, { tasks: tasksOfActions, outside: bench.outside })
const nuria = () => personIn(bench.test.database, 'Nuria Campos', 'manager', { manages: [home] })

/** So that the next test finds nothing of this one waiting. */
async function finish(taskId: string) {
  await cancelTask(bench.marta, taskId)
}

it('puts another one in its place, with what they wrote, and the same person can approve it', async () => {
  const to = bench.newClient()
  const { taskId, row } = await bench.proposed()
  const revised = await revise(row)
  expect(revised).toMatchObject({
    status: 'pending',
    rule: row.rule,
    decided: null,
    action: {
      args: { threadId: 'hilo-ines', ...BETTER },
      resolved: row.resolved,
      reason: row.reason,
      dataUsed: row.dataUsed,
    },
  })
  expect(revised.id).not.toBe(row.id)
  expect(revised.contentHash).not.toBe(row.contentHash)
  const before = await readApproval(bench.marta, row.id, tasksOfActions)
  expect(before).toMatchObject({
    status: 'superseded',
    supersededBy: revised.id,
    // When that was is when the other one was asked for: with when that one is decided, how long somebody took.
    decided: { by: { type: 'user', label: 'Marta Quiroga' }, at: null },
    action: { args: { body: 'Hola, Inés.' } },
  })
  await expect(bench.decide(row)).rejects.toMatchObject({ code: 'conflict' })

  const { task, approvalIds } = await bench.read(taskId)
  expect(task.status).toBe('waiting_approval')
  expect(approvalIds).toEqual([row.id, revised.id])
  await bench.decide(revised)
  await bench.until(taskId, 'done')
  await expect.poll(() => bench.inbox(to)).toHaveLength(1)
  expect(bench.inbox(to)[0]?.text).toContain(BETTER.body)
  expect(await bench.mailsOf(row.id)).toEqual([])

  const audited = async (id: string) =>
    (await bench.auditOf(id)).map(({ action, actor }) => [action, actor.label])
  expect(await audited(row.id)).toEqual([['approval.revised', 'Marta Quiroga']])
  expect(await audited(revised.id)).toEqual([
    ['approval.approved', 'Marta Quiroga'],
    ['action.done', support.name],
  ])
  const flows = await bench.admin.query('SELECT state FROM flow WHERE id = ANY($1)', [approvalIds])
  expect(flows.rows).toEqual([{ state: 'finished' }, { state: 'finished' }])
})

it('changes only what the agent writes and the client reads', async () => {
  const { taskId, row } = await bench.proposed()
  const wrong: Record<string, JsonValue>[] = [
    { threadId: 'otro-hilo' },
    { ...BETTER, threadId: 'otro-hilo' },
    { to: 'otra@cliente.example' },
    { signature: 'Otra firma' },
    { reason: 'Otro motivo' },
    {},
    { body: '' },
    { body: '\u200B\u202E' },
    { body: 7 },
    { body: 'a'.repeat(6001) },
    // As it was, or as it is once it is clean.
    { body: 'Hola, Inés.' },
    { body: 'Hola,\u200B Inés.' },
  ]
  for (const args of wrong) {
    await expect(revise(row, args), JSON.stringify(args).slice(0, 80)).rejects.toMatchObject({
      code: 'invalid',
    })
  }
  expect(await bench.actionOf(taskId)).toMatchObject({
    status: 'pending',
    contentHash: row.contentHash,
  })
  const { action } = await revise(row, { body: 'Buenas,\u202E Inés.' })
  expect(action.args).toEqual({ threadId: 'hilo-ines', body: 'Buenas, Inés.' })
  await finish(taskId)
})

it('goes with what code adds to it by then', async () => {
  const { taskId, row } = await bench.proposed()
  bench.world.envelope.signature = 'Agente nuevo · Brisa Norte'
  expect((await revise(row)).action.resolved).toMatchObject({
    signature: 'Agente nuevo · Brisa Norte',
  })
  await finish(taskId)
})

describe('is not for', () => {
  it('whoever could not decide about it', async () => {
    const asker = personIn(bench.test.database, 'Iván Peralta', 'manager', { manages: [] })
    const stranger = personIn(bench.test.database, 'Rosa Nadie', 'employee')
    const taskId = await bench.ask('Contesta a Inés.', { by: asker })
    await bench.until(taskId, 'waiting_approval')
    const row = await bench.actionOf(taskId)
    await expect(revise(row, BETTER, asker)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(revise(row, BETTER, stranger)).rejects.toMatchObject({ code: 'not_found' })
    // Nor for whoever has stopped being able to while they waited.
    const before: OrgContext = { ...nuria(), again: async () => asker }
    await expect(revise(row, BETTER, before)).rejects.toMatchObject({ code: 'forbidden' })
    expect((await revise(row, BETTER, nuria())).status).toBe('pending')
    await finish(taskId)
  })

  it('whoever had something else in front, nor what is already over', async () => {
    const { taskId, row } = await bench.proposed()
    const contentHash = row.contentHash.replace(/^./, (first) => (first === '0' ? '1' : '0'))
    await expect(revise({ ...row, contentHash })).rejects.toMatchObject({ code: 'conflict' })
    await bench.admin.query(
      "UPDATE action SET expires_at = now() - interval '1 second' WHERE id = $1",
      [row.id],
    )
    await expect(revise(row)).rejects.toMatchObject({ code: 'conflict' })
    await finish(taskId)
    await expect(revise(row)).rejects.toMatchObject({ code: 'conflict' })
    expect(await bench.actionsOf(taskId)).toHaveLength(1)
  })

  it('what the gate would not let through any more', async () => {
    const { taskId, row } = await bench.proposed()
    const given = await bench.inCompany((tx) =>
      tx.delete(agentGrant).where(eq(agentGrant.agentId, support.id)).returning(),
    )
    await expect(revise(row)).rejects.toMatchObject({ code: 'conflict' })
    await bench.inCompany((tx) => tx.insert(agentGrant).values(given))
    expect(await bench.actionOf(taskId)).toMatchObject({ status: 'pending' })
    await finish(taskId)
  })
})

describe('at the same time as somebody else', () => {
  /** Both wait for the task in this order, and then there is nobody in their way. */
  async function race(taskId: string, ...both: (() => Promise<{ status: string }>)[]) {
    await bench.admin.query('BEGIN')
    await bench.admin.query('SELECT FROM task WHERE id = $1 FOR UPDATE', [taskId])
    const running: Promise<string>[] = []
    for (const one of both) {
      running.push(
        one().then(
          ({ status }) => status,
          (error) => error.code,
        ),
      )
      await untilWaiting(bench.test, running.length, running.at(-1))
    }
    await bench.admin.query('COMMIT')
    return Promise.all(running)
  }

  it('approves it, only the first of them is heard, and only what was approved goes out', async () => {
    for (const who of ['approve', 'revise']) {
      const to = bench.newClient()
      const { taskId, row } = await bench.proposed()
      const [approve, change] = [() => bench.decide(row, nuria()), () => revise(row)]
      const ends = await race(
        taskId,
        ...(who === 'approve' ? [approve, change] : [change, approve]),
      )
      expect(ends).toEqual([who === 'approve' ? 'approved' : 'pending', 'conflict'])
      if (who === 'revise') {
        expect(bench.inbox(to)).toEqual([])
        const pending = (await bench.actionsOf(taskId)).filter(({ status }) => status === 'pending')
        expect(pending).toHaveLength(1)
        for (const one of pending) await bench.decide(one)
      }
      await bench.until(taskId, 'done')
      await expect.poll(() => bench.inbox(to)).toHaveLength(1)
      const text = bench.inbox(to)[0]?.text
      expect(text?.includes(BETTER.body)).toBe(who === 'revise')
    }
  })

  it('changes it too, there is only one in its place', async () => {
    const { taskId, row } = await bench.proposed()
    const ends = await race(
      taskId,
      () => revise(row),
      () => revise(row, { body: 'Otra cosa.' }, nuria()),
    )
    expect(ends).toEqual(['pending', 'conflict'])
    expect((await bench.actionsOf(taskId)).map(({ status }) => status)).toEqual([
      'superseded',
      'pending',
    ])
    await finish(taskId)
  })
})

it('turned down afterwards, goes back to the agent as it was left', async () => {
  bench.going([['Hola, Inés.'], ['Buenos días, Inés.']])
  const { taskId, row } = await bench.proposed()
  await bench.decide(await revise(row), bench.marta, 'rejected')
  await expect.poll(() => bench.actionsOf(taskId)).toHaveLength(3)
  await bench.until(taskId, 'waiting_approval')
  const again = bench.turnsOf(taskId, 'work').at(-1)
  expect(again?.parts.find(({ kind }) => kind === 'note')?.text).toBe('No digas eso.')
  expect(again?.parts.some(({ text }) => text.includes(BETTER.body))).toBe(true)
  await finish(taskId)
})
