import type { AgentLive } from '@office/contracts/api'
import { brisaNorte } from '@office/testkit'
import { and, asc, eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { wakeFlow } from '../../src/flows/index.ts'
import type { OrgContext } from '../../src/http/context.ts'
import { haltAgents } from '../../src/modules/agents/halts.ts'
import { listAgentsLive } from '../../src/modules/agents/index.ts'
import { agent, agentGrant } from '../../src/modules/agents/tables.ts'
import { decideApproval, readApproval } from '../../src/modules/approvals/index.ts'
import { action } from '../../src/modules/approvals/tables.ts'
import { auditLog } from '../../src/modules/audit/tables.ts'
import { resumeWork, tasksOfActions, workOfAgent } from '../../src/modules/work/index.ts'
import { openFakeReply, reply } from './actions.ts'
import { setLimits } from './agents.ts'
import { finishes, openTaskBench, plansFor, type TaskBench, uses } from './task-bench.ts'
import { untilWaiting } from './waiting.ts'
import { agentCalled, eventsOf, expectEventsTellItAll, personIn } from './work.ts'

// What an agent wants to do outside the company, from when it asks for it until it is done, or is not (spec 301).
// With a worker, the simulated model and a `mail.reply` that only exists here.

let bench: TaskBench
let before: AgentLive[]
let admin: Awaited<ReturnType<TaskBench['test']['connect']>>
const { world, outside } = openFakeReply()
const support = agentCalled('Agente de atención')
const home = support.departmentId ?? ''
const [elsewhere = ''] = brisaNorte.departments.map(({ id }) => id).filter((id) => id !== home)
const A_DAY = 86_400_000

beforeAll(async () => {
  bench = await openTaskBench({ outside })
  admin = await bench.test.connect('admin')
  before = await bench.inCompany(listAgentsLive)
})
beforeEach(() => {
  world.isNew = true
  world.envelope.signature = 'Agente de atención · Brisa Norte'
  world.beforePreparing = async () => {}
  world.beforeCarryingOut = async () => {}
  bench.model(({ kind, used }) => {
    if (kind === 'plan') return plansFor(support.id)
    if (kind !== 'work') return undefined
    return used.length > 0 ? finishes('He redactado la respuesta.') : uses('mail.reply', reply())
  })
})
afterEach(async () => {
  await autonomy('supervised')
})
afterAll(async () => {
  await admin?.end()
  await bench?.close()
})

const autonomy = (level: typeof agent.$inferInsert.autonomy) =>
  bench.inCompany((tx) => tx.update(agent).set({ autonomy: level }).where(eq(agent.id, support.id)))
const actionsOf = (taskId: string) =>
  bench.inCompany((tx) =>
    tx.select().from(action).where(eq(action.taskId, taskId)).orderBy(asc(action.requestedAt)),
  )
const ofTask = async (taskId: string) => {
  const rows = await actionsOf(taskId)
  const [row] = rows
  if (!row || rows.length > 1) throw new Error(`Hay ${rows.length} acciones`)
  return row
}
const mailsOf = async (actionId: string) =>
  (await admin.query('SELECT message, status FROM outbox WHERE action_id = $1', [actionId])).rows
const auditOf = (actionId: string) =>
  bench.inCompany((tx) =>
    tx
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.topic, 'work')))
      .orderBy(asc(auditLog.at))
      .then((rows) => rows.filter(({ subject }) => subject.id === actionId)),
  )
/** One that waits for a person, with its task. */
async function ask() {
  const taskId = await bench.ask('Contesta a Inés.')
  await bench.until(taskId, 'waiting_approval')
  return { taskId, row: await ofTask(taskId) }
}
const decide = (
  { id, contentHash }: Pick<typeof action.$inferSelect, 'id' | 'contentHash'>,
  by: OrgContext = bench.marta,
  decision: 'approved' | 'rejected' = 'approved',
) => {
  const how =
    decision === 'approved'
      ? ({ decision, note: null } as const)
      : ({ decision, note: 'No digas eso.' } as const)
  return decideApproval(by, id, { contentHash, ...how }, tasksOfActions)
}
/** How many times its flow has looked at it so far. */
const looksAt = async (id: string) =>
  (await admin.query("SELECT FROM flow_step WHERE flow_id = $1 AND name = 'carry out'", [id]))
    .rowCount ?? 0
/** Comes back when its flow has looked again because of this. Before, nothing that it does would be seen. */
async function looksAfter(id: string, change: () => Promise<unknown>) {
  await expect.poll(() => looksAt(id)).toBeGreaterThan(0)
  const before = await looksAt(id)
  await change()
  await expect.poll(() => looksAt(id)).toBeGreaterThan(before)
}
/** As when its alarm rings: whoever waits for days looks again. */
const wake = (id: string) => bench.inCompany((tx) => wakeFlow(tx, { name: 'approvals.action' }, id))
const halt = (halted: boolean) =>
  haltAgents(
    bench.marta,
    { scope: { type: 'agent', id: support.id }, halted, reason: null },
    { resumeWork },
  )
/** Everything that happens to it while there is nobody to do it, and then there is. */
async function meanwhile(change: () => Promise<unknown>) {
  await bench.stopWorking()
  await change()
  await bench.startWorking()
}

describe('one that somebody has to approve', () => {
  it('leaves the task waiting, and everybody can see for what', async () => {
    const { taskId, row } = await ask()
    // It only waits when there is nothing else to do: it has been reviewed as well.
    expect((await bench.kindsOf(taskId)).at(-1)).toBe('review done')
    const { task, ...detail } = await bench.read(taskId)
    expect(detail.approvalIds).toEqual([row.id])
    expect(task.assignee).toMatchObject({ id: support.id })
    // Its agent has gone on, and said that it has finished.
    expect(await bench.kindsOf(taskId)).toContain('work done')
    const now = (await bench.inCompany(listAgentsLive)).find((one) => one.agentId === support.id)
    expect(now).toMatchObject({
      state: 'waiting_approval',
      taskId,
      detail: 'Responder a un cliente',
    })
    expect(await readApproval(bench.marta, row.id, tasksOfActions)).toMatchObject({
      status: 'pending',
      agentName: support.name,
      taskId,
      contentHash: row.contentHash,
      action: { args: { body: 'Hola, Inés.' }, resolved: world.envelope },
      requestedAt: row.requestedAt.toISOString(),
      decided: null,
    })
    expect(await mailsOf(row.id)).toEqual([])
    // It cannot be deleted without telling what it has half way.
    const { titles } = await bench.inCompany((tx) =>
      workOfAgent(tx, bench.marta.session, support.id),
    )
    expect(titles).toContain(task.title)

    await decide(row)
    const done = await bench.until(taskId, 'done')
    expect(done.result).toContain('He redactado la respuesta.')
    expect(done.result).not.toContain('No se ha hecho')
  })

  it('goes out once, exactly as it was approved, and it stays written who let it', async () => {
    const { taskId, row } = await ask()
    const approval = await decide(row)
    expect(approval).toMatchObject({
      status: 'approved',
      // With both times, it would say how long somebody took.
      requestedAt: null,
      expiresAt: null,
      decided: { by: { type: 'user', label: 'Marta Quiroga' }, note: null },
    })
    await bench.until(taskId, 'done')
    const [mail, ...others] = await mailsOf(row.id)
    expect(others).toEqual([])
    const { to, subject, notice, signature } = world.envelope
    expect(mail.message).toMatchObject({ kind: 'mail', to, subject })
    for (const text of [notice ?? '', 'Hola, Inés.', signature]) {
      expect(mail.message.text).toContain(text)
    }
    expect(await ofTask(taskId)).toMatchObject({
      status: 'approved',
      outcome: 'done',
      detail: null,
    })

    const entries = await auditOf(row.id)
    expect(entries.map(({ action, actor }) => [action, actor.label])).toEqual([
      ['approval.approved', 'Marta Quiroga'],
      ['action.done', support.name],
    ])
    expect(entries[1]).toMatchObject({
      text: 'ha hecho «Responder a un cliente»',
      approvedBy: { type: 'user', label: 'Marta Quiroga' },
      taskId,
      departmentId: home,
    })
    // Two calls to the model: one to ask for it, and another one to finish.
    expect(Number(entries[1]?.costUsd)).toBeCloseTo(0.002)
    const labels = entries[1]?.details.map(({ label }) => label)
    expect(labels).toEqual(['Con qué datos', 'Qué dice la puerta'])

    const events = (await eventsOf(bench.test.database, bench.orgId)).filter(
      (event) => event.taskId === taskId && event.type.startsWith('approval.'),
    )
    expect(events.map(({ type, actor }) => [type, actor.type])).toEqual([
      ['approval.requested', 'agent'],
      ['approval.resolved', 'user'],
    ])
    await expectEventsTellItAll(bench.test.database, bench.orgId, before)
  })

  it('does not go out when it is turned down, and the result says so without the reason', async () => {
    const { taskId, row } = await ask()
    await decide(row, bench.marta, 'rejected')
    const { result } = await bench.until(taskId, 'done')
    expect(result).toContain('No se ha hecho «Responder a un cliente»')
    expect(result).not.toContain('No digas eso')
    expect(await mailsOf(row.id)).toEqual([])
    const [entry, ...others] = await auditOf(row.id)
    expect(others).toEqual([])
    expect(JSON.stringify(entry)).not.toContain('No digas eso')
  })

  it('expires after a week, and then nobody can approve it', async () => {
    const { taskId, row } = await ask()
    bench.pass(7 * A_DAY - 60_000)
    await looksAfter(row.id, () => wake(row.id))
    expect(await ofTask(taskId)).toMatchObject({ status: 'pending' })
    bench.pass(120_000)
    await wake(row.id)
    const { result } = await bench.until(taskId, 'done')
    expect(result).toContain('Ha caducado sin que nadie lo apruebe.')
    expect(await ofTask(taskId)).toMatchObject({
      status: 'expired',
      decidedBy: { type: 'system' },
      outcome: null,
    })
    await expect(decide(row)).rejects.toMatchObject({ code: 'conflict' })
    expect(await mailsOf(row.id)).toEqual([])
    bench.pass(-(7 * A_DAY + 60_000))
  })

  it('cannot be approved when its time is over and nobody has noticed yet', async () => {
    const { taskId, row } = await ask()
    await bench.stopWorking()
    await admin.query(
      "UPDATE action SET requested_at = now() - interval '8 days', expires_at = now() - interval '1 second' WHERE id = $1",
      [row.id],
    )
    await expect(decide(row)).rejects.toMatchObject({ code: 'conflict' })
    await bench.startWorking()
    await wake(row.id)
    await bench.until(taskId, 'done')
    expect(await mailsOf(row.id)).toEqual([])
  })
})

describe('whoever decides', () => {
  const nuria = () => personIn(bench.test.database, 'Nuria Campos', 'manager', { manages: [home] })
  const other = () =>
    personIn(bench.test.database, 'Iván Peralta', 'manager', { manages: [elsewhere] })

  it('runs the department of the agent, or the company', async () => {
    const { taskId, row } = await ask()
    // For whoever can read neither the task nor decide, there is nothing.
    await expect(decide(row, other())).rejects.toMatchObject({ code: 'not_found' })
    await expect(readApproval(other(), row.id, tasksOfActions)).rejects.toMatchObject({
      code: 'not_found',
    })
    expect(await decide(row, nuria())).toMatchObject({ status: 'approved' })
    await bench.until(taskId, 'done')
  })

  it('can read the task and still not have a say', async () => {
    const asker = other()
    const taskId = await bench.ask('Contesta a Inés.', { by: asker })
    await bench.until(taskId, 'waiting_approval')
    const row = await ofTask(taskId)
    expect(await readApproval(asker, row.id, tasksOfActions)).toMatchObject({ status: 'pending' })
    await expect(decide(row, asker)).rejects.toMatchObject({ code: 'forbidden' })
    expect(await ofTask(taskId)).toMatchObject({ status: 'pending' })
    await decide(row)
    await bench.until(taskId, 'done')
  })

  it('does so about what they had in front, to the last comma', async () => {
    const { taskId, row } = await ask()
    const contentHash = row.contentHash.replace(/^./, (first) => (first === '0' ? '1' : '0'))
    await expect(decide({ ...row, contentHash })).rejects.toMatchObject({ code: 'conflict' })
    expect(await ofTask(taskId)).toMatchObject({ status: 'pending' })
    await decide(row)
    await bench.until(taskId, 'done')
  })

  it('is the first one of two, and only that one', async () => {
    const { taskId, row } = await ask()
    await admin.query('BEGIN')
    await admin.query('SELECT FROM task WHERE id = $1 FOR UPDATE', [taskId])
    const both = Promise.allSettled([decide(row), decide(row, nuria(), 'rejected')])
    await untilWaiting(bench.test, 2, both)
    await admin.query('COMMIT')
    const ends = (await both).map((one) =>
      one.status === 'fulfilled' ? one.value.status : one.reason.code,
    )
    expect(ends).toContain('conflict')
    await bench.until(taskId, 'done')
    const { status } = await ofTask(taskId)
    expect(ends.filter((end) => end !== 'conflict')).toEqual([status])
    expect(await mailsOf(row.id)).toHaveLength(status === 'approved' ? 1 : 0)
    expect(
      (await auditOf(row.id)).filter(({ action }) => action.startsWith('approval.')),
    ).toHaveLength(1)
  })

  it('waits for whoever has it in their hands, and finds it as they leave it', async () => {
    const { taskId, row } = await ask()
    await admin.query('BEGIN')
    await admin.query(
      `UPDATE action SET status = 'withdrawn', decided_at = now(),
         decided_by = '{"type":"system","id":null,"label":"Prueba"}' WHERE id = $1`,
      [row.id],
    )
    const decided = decide(row).catch((error) => error.code)
    await untilWaiting(bench.test, 1, decided)
    await admin.query('COMMIT')
    expect(await decided).toBe('conflict')
    expect(await ofTask(taskId)).toMatchObject({ status: 'withdrawn', outcome: null })
    expect(await mailsOf(row.id)).toEqual([])
  })

  it('has no say any more if it was taken away while they waited', async () => {
    const { taskId, row } = await ask()
    const before = nuria()
    const context: OrgContext = { ...before, again: async () => other() }
    await expect(decide(row, context)).rejects.toMatchObject({ code: 'forbidden' })
    expect(await ofTask(taskId)).toMatchObject({ status: 'pending' })
    await decide(row)
    await bench.until(taskId, 'done')
  })
})

describe('one that nobody has to approve', () => {
  it('goes out by itself, and it is written down all the same', async () => {
    await autonomy('autonomous')
    const taskId = await bench.ask('Contesta a Inés.')
    const { approvalIds } = await bench.until(taskId, 'done')
    expect(approvalIds).toEqual([])
    const row = await ofTask(taskId)
    expect(row).toMatchObject({ status: 'allowed', rule: null, outcome: 'done' })
    expect(await mailsOf(row.id)).toHaveLength(1)
    const [entry, ...others] = await auditOf(row.id)
    expect(others).toEqual([])
    expect(entry).toMatchObject({ action: 'action.done', approvedBy: null })
    // It is not an approval, so nobody finds it among them.
    await expect(readApproval(bench.marta, row.id, tasksOfActions)).rejects.toMatchObject({
      code: 'not_found',
    })
  })
})

describe('right before it goes out', () => {
  it('is asked for again when it would not be exactly what was approved', async () => {
    const { taskId, row } = await ask()
    await meanwhile(async () => {
      await decide(row)
      world.envelope.signature = 'Otro nombre · Brisa Norte'
    })
    await expect.poll(() => actionsOf(taskId)).toHaveLength(2)
    const [old, next] = await actionsOf(taskId)
    expect(old).toMatchObject({ status: 'superseded', supersededBy: next?.id, outcome: null })
    expect(next).toMatchObject({
      status: 'pending',
      rule: row.rule,
      args: row.args,
      dataUsed: row.dataUsed,
      resolved: { signature: 'Otro nombre · Brisa Norte' },
    })
    expect(next?.contentHash).not.toBe(row.contentHash)
    expect([...(await mailsOf(row.id)), ...(await mailsOf(next?.id ?? ''))]).toEqual([])
    // What was approved is worth nothing any more.
    await expect(decide(row)).rejects.toMatchObject({ code: 'conflict' })
    if (next) await decide(next)
    await bench.until(taskId, 'done')
    const [mail] = await mailsOf(next?.id ?? '')
    expect(mail.message.text).toContain('Otro nombre')
    expect(await mailsOf(row.id)).toEqual([])
  })

  it('waits while its agent is stopped, and goes out when it is not', async () => {
    const { taskId, row } = await ask()
    await halt(true)
    await looksAfter(row.id, () => decide(row))
    await looksAfter(row.id, () => wake(row.id))
    expect(await ofTask(taskId)).toMatchObject({ status: 'approved', outcome: null })
    expect(await mailsOf(row.id)).toEqual([])
    await halt(false)
    await bench.until(taskId, 'done')
    expect(await mailsOf(row.id)).toHaveLength(1)
  })

  it.each([
    [
      'the company forbids it',
      () => bench.inCompany((tx) => setLimits(tx, { forbiddenTools: ['mail.reply'] })),
      'los límites de la empresa',
      () => bench.inCompany((tx) => setLimits(tx, { forbiddenTools: [] })),
    ],
    [
      'its agent is not allowed to use it any more',
      () =>
        bench.inCompany((tx) =>
          tx
            .delete(agentGrant)
            .where(and(eq(agentGrant.agentId, support.id), eq(agentGrant.tool, 'mail.reply'))),
        ),
      'ya no tiene permiso',
      () =>
        bench.inCompany((tx) =>
          tx.insert(agentGrant).values({ agentId: support.id, tool: 'mail.reply' }),
        ),
    ],
    [
      'its agent is blocked',
      () => autonomy('blocked'),
      'está bloqueado',
      () => autonomy('supervised'),
    ],
    [
      'it breaks half way',
      async () => {
        world.beforeCarryingOut = () => Promise.reject(new TypeError('boom'))
      },
      'Ha fallado algo dentro de Parlix',
      async () => {},
    ],
  ])('is not done if %s, although it was approved', async (_what, change, why, undo) => {
    const { taskId, row } = await ask()
    await meanwhile(async () => {
      await decide(row)
      await change()
    })
    const { result } = await bench.until(taskId, 'done')
    await undo()
    expect(result).toContain(why)
    expect(await ofTask(taskId)).toMatchObject({ status: 'approved', outcome: 'failed' })
    expect(await mailsOf(row.id)).toEqual([])
    const entries = await auditOf(row.id)
    expect(entries.at(-1)).toMatchObject({ action: 'action.failed' })
  })

  it('leaves nothing half done when it breaks after leaving the mail', async () => {
    const { taskId, row } = await ask()
    const real = outside['mail.reply']
    if (!real) throw new Error('Falta')
    const { carryOut } = real
    await meanwhile(async () => {
      await decide(row)
      real.carryOut = async (tx, wanted) => {
        await carryOut(tx, wanted)
        throw new TypeError('boom')
      }
    })
    await bench.until(taskId, 'done')
    real.carryOut = carryOut
    expect(await ofTask(taskId)).toMatchObject({ outcome: 'failed' })
    expect(await mailsOf(row.id)).toEqual([])
  })

  it('asks a person if the gate has come to want one since it let it through', async () => {
    await autonomy('autonomous')
    let times = 0
    world.beforePreparing = async () => {
      times += 1
      // The first one is to propose it, and the second one to do it.
      if (times === 2) await autonomy('supervised')
    }
    const taskId = await bench.ask('Contesta a Inés.')
    await bench.until(taskId, 'waiting_approval')
    const [free, asked, ...others] = await actionsOf(taskId)
    expect(others).toEqual([])
    expect(free).toMatchObject({ status: 'superseded', rule: null, supersededBy: asked?.id })
    expect(asked).toMatchObject({
      status: 'pending',
      rule: 'autonomy',
      contentHash: free?.contentHash,
    })
    expect([...(await mailsOf(free?.id ?? '')), ...(await mailsOf(asked?.id ?? ''))]).toEqual([])
    if (asked) await decide(asked)
    await bench.until(taskId, 'done')
    expect(await mailsOf(asked?.id ?? '')).toHaveLength(1)
    expect(await mailsOf(free?.id ?? '')).toEqual([])
  })
})
