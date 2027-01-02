import { previewOf } from '@office/contracts'
import type { AgentLive } from '@office/contracts/api'
import { brisaNorte } from '@office/testkit'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { OrgContext } from '../../src/http/context.ts'
import { listAgentsLive } from '../../src/modules/agents/index.ts'
import { agentGrant } from '../../src/modules/agents/tables.ts'
import { readApproval } from '../../src/modules/approvals/index.ts'
import { tasksOfActions, workOfAgent } from '../../src/modules/work/index.ts'
import { type ActionBench, home, openActionBench, support } from './action-bench.ts'
import { reply } from './actions.ts'
import { setLimits } from './agents.ts'
import { finishes, plansFor, uses } from './task-bench.ts'
import { untilWaiting } from './waiting.ts'
import { eventsOf, expectEventsTellItAll, personIn } from './work.ts'

// What an agent wants to do outside the company, from when it asks for it until it is done, or is not (spec 301).
// With a worker, the simulated model and a `mail.reply` that only exists here.

let bench: ActionBench
let before: AgentLive[]
const [elsewhere = ''] = brisaNorte.departments.map(({ id }) => id).filter((id) => id !== home)
const A_DAY = 86_400_000

beforeAll(async () => {
  bench = await openActionBench()
  before = await bench.inCompany(listAgentsLive)
})
beforeEach(() => bench.reset())
afterAll(() => bench?.close())

describe('one that somebody has to approve', () => {
  it('leaves the task waiting, and everybody can see for what', async () => {
    const { taskId, row } = await bench.proposed()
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
      // Not even for whoever runs the company: it would say how long somebody takes.
      since: null,
    })
    expect(await readApproval(bench.marta, row.id, tasksOfActions)).toMatchObject({
      status: 'pending',
      agentName: support.name,
      taskId,
      contentHash: row.contentHash,
      action: { args: { body: 'Hola, Inés.' }, resolved: bench.world.envelope },
      requestedAt: row.requestedAt.toISOString(),
      decided: null,
    })
    expect(await bench.mailsOf(row.id)).toEqual([])
    // It cannot be deleted without telling what it has half way.
    const { titles } = await bench.inCompany((tx) =>
      workOfAgent(tx, bench.marta.session, support.id),
    )
    expect(titles).toContain(task.title)

    await bench.decide(row)
    const done = await bench.until(taskId, 'done')
    expect(done.result).toContain('He redactado la respuesta.')
    expect(done.result).not.toContain('No se ha hecho')
  })

  it('goes out once, exactly as it was approved, and it stays written who let it', async () => {
    const { taskId, row } = await bench.proposed()
    const approval = await bench.decide(row)
    expect(approval).toMatchObject({
      status: 'approved',
      // With both times, it would say how long somebody took.
      requestedAt: null,
      expiresAt: null,
      decided: { by: { type: 'user', label: 'Marta Quiroga' }, note: null },
    })
    await bench.until(taskId, 'done')
    const [mail, ...others] = await bench.mailsOf(row.id)
    expect(others).toEqual([])
    const { to, subject, notice, signature } = bench.world.envelope
    expect(mail.message).toMatchObject({ kind: 'mail', to, subject })
    for (const text of [notice ?? '', 'Hola, Inés.', signature]) {
      expect(mail.message.text).toContain(text)
    }
    expect(await bench.actionOf(taskId)).toMatchObject({
      status: 'approved',
      outcome: 'done',
      detail: null,
    })

    const entries = await bench.auditOf(row.id)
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
    const { taskId, row } = await bench.proposed()
    await bench.decide(row, bench.marta, 'rejected')
    const { result } = await bench.until(taskId, 'done')
    expect(result).toContain('No se ha hecho «Responder a un cliente»')
    expect(result).not.toContain('No digas eso')
    expect(await bench.mailsOf(row.id)).toEqual([])
    const [entry, ...others] = await bench.auditOf(row.id)
    expect(others).toEqual([])
    expect(JSON.stringify(entry)).not.toContain('No digas eso')
  })

  it('expires after a week, and then nobody can approve it', async () => {
    const { taskId, row } = await bench.proposed()
    bench.pass(7 * A_DAY - 60_000)
    await bench.looksAfter(row.id, () => bench.wakeAction(row.id))
    expect(await bench.actionOf(taskId)).toMatchObject({ status: 'pending' })
    bench.pass(120_000)
    await bench.wakeAction(row.id)
    const { result } = await bench.until(taskId, 'done')
    expect(result).toContain('Ha caducado sin que nadie lo apruebe.')
    expect(await bench.actionOf(taskId)).toMatchObject({
      status: 'expired',
      decidedBy: { type: 'system' },
      outcome: null,
    })
    await expect(bench.decide(row)).rejects.toMatchObject({ code: 'conflict' })
    expect(await bench.mailsOf(row.id)).toEqual([])
    bench.pass(-(7 * A_DAY + 60_000))
  })

  it('cannot be approved when its time is over and nobody has noticed yet', async () => {
    const { taskId, row } = await bench.proposed()
    await bench.stopWorking()
    await bench.admin.query(
      "UPDATE action SET requested_at = now() - interval '8 days', expires_at = now() - interval '1 second' WHERE id = $1",
      [row.id],
    )
    await expect(bench.decide(row)).rejects.toMatchObject({ code: 'conflict' })
    await bench.startWorking()
    await bench.wakeAction(row.id)
    await bench.until(taskId, 'done')
    expect(await bench.mailsOf(row.id)).toEqual([])
  })
})

describe('whoever decides', () => {
  const nuria = () => personIn(bench.test.database, 'Nuria Campos', 'manager', { manages: [home] })
  const other = () =>
    personIn(bench.test.database, 'Iván Peralta', 'manager', { manages: [elsewhere] })

  it('runs the department of the agent, or the company', async () => {
    const { taskId, row } = await bench.proposed()
    // For whoever can read neither the task nor decide, there is nothing.
    await expect(bench.decide(row, other())).rejects.toMatchObject({ code: 'not_found' })
    await expect(readApproval(other(), row.id, tasksOfActions)).rejects.toMatchObject({
      code: 'not_found',
    })
    expect(await bench.decide(row, nuria())).toMatchObject({ status: 'approved' })
    await bench.until(taskId, 'done')
  })

  it('can read the task and still not have a say', async () => {
    const asker = other()
    const taskId = await bench.ask('Contesta a Inés.', { by: asker })
    await bench.until(taskId, 'waiting_approval')
    const row = await bench.actionOf(taskId)
    expect(await readApproval(asker, row.id, tasksOfActions)).toMatchObject({ status: 'pending' })
    await expect(bench.decide(row, asker)).rejects.toMatchObject({ code: 'forbidden' })
    expect(await bench.actionOf(taskId)).toMatchObject({ status: 'pending' })
    await bench.decide(row)
    await bench.until(taskId, 'done')
  })

  it('does so about what they had in front, to the last comma', async () => {
    const { taskId, row } = await bench.proposed()
    const contentHash = row.contentHash.replace(/^./, (first) => (first === '0' ? '1' : '0'))
    await expect(bench.decide({ ...row, contentHash })).rejects.toMatchObject({ code: 'conflict' })
    expect(await bench.actionOf(taskId)).toMatchObject({ status: 'pending' })
    await bench.decide(row)
    await bench.until(taskId, 'done')
  })

  it('has in front the subject that the client will read, and that is what is approved', async () => {
    bench.newClient()
    bench.world.envelope.subject = '  =?utf-8?B?T3RyYSBjb3Nh?=  \u202Eaire '
    const { taskId, row } = await bench.proposed()
    const approval = await readApproval(bench.marta, row.id, tasksOfActions)
    const subject = '= ?utf-8?B?T3RyYSBjb3Nh?= aire'
    expect(previewOf(approval.action)).toMatchObject({ kind: 'mail', subject })
    await bench.decide(row)
    await bench.until(taskId, 'done')
    expect(await bench.actionsOf(taskId)).toHaveLength(1)
    expect((await bench.mailOf(row.id))?.message.subject).toBe(subject)
  })

  it('has in front the signature with its emoji, and that is what is sent', async () => {
    const to = bench.newClient()
    bench.world.envelope.signature = 'Ana \u260E\uFE0F · Brisa Norte'
    const { taskId, row } = await bench.proposed()
    expect(row.resolved.signature).toBe('Ana \u260E\uFE0F · Brisa Norte')
    await bench.decide(row)
    await bench.until(taskId, 'done')
    await expect.poll(() => bench.inbox(to)).toHaveLength(1)
    expect(bench.inbox(to)[0]?.text).toContain('Ana \u260E\uFE0F · Brisa Norte')
  })

  it('is the first one of two, and only that one', async () => {
    const { taskId, row } = await bench.proposed()
    await bench.admin.query('BEGIN')
    await bench.admin.query('SELECT FROM task WHERE id = $1 FOR UPDATE', [taskId])
    const both = Promise.allSettled([bench.decide(row), bench.decide(row, nuria(), 'rejected')])
    await untilWaiting(bench.test, 2, both)
    await bench.admin.query('COMMIT')
    const ends = (await both).map((one) =>
      one.status === 'fulfilled' ? one.value.status : one.reason.code,
    )
    expect(ends).toContain('conflict')
    await bench.until(taskId, 'done')
    const { status } = await bench.actionOf(taskId)
    expect(ends.filter((end) => end !== 'conflict')).toEqual([status])
    expect(await bench.mailsOf(row.id)).toHaveLength(status === 'approved' ? 1 : 0)
    expect(
      (await bench.auditOf(row.id)).filter(({ action }) => action.startsWith('approval.')),
    ).toHaveLength(1)
  })

  it('waits for whoever has it in their hands, and finds it as they leave it', async () => {
    const { taskId, row } = await bench.proposed()
    await bench.admin.query('BEGIN')
    await bench.admin.query(
      `UPDATE action SET status = 'withdrawn', decided_at = now(),
         decided_by = '{"type":"system","id":null,"label":"Prueba"}' WHERE id = $1`,
      [row.id],
    )
    const decided = bench.decide(row).catch((error) => error.code)
    await untilWaiting(bench.test, 1, decided)
    await bench.admin.query('COMMIT')
    expect(await decided).toBe('conflict')
    expect(await bench.actionOf(taskId)).toMatchObject({ status: 'withdrawn', outcome: null })
    expect(await bench.mailsOf(row.id)).toEqual([])
  })

  it('has no say any more if it was taken away while they waited', async () => {
    const { taskId, row } = await bench.proposed()
    const before = nuria()
    const context: OrgContext = { ...before, again: async () => other() }
    await expect(bench.decide(row, context)).rejects.toMatchObject({ code: 'forbidden' })
    expect(await bench.actionOf(taskId)).toMatchObject({ status: 'pending' })
    await bench.decide(row)
    await bench.until(taskId, 'done')
  })
})

describe('one that nobody has to approve', () => {
  it('asked for again in the same turn, when it is already done, is the same one', async () => {
    await bench.autonomy('autonomous')
    bench.world.isNew = false
    const to = bench.newClient()
    bench.model(async ({ kind, used, taskId }) => {
      if (kind === 'plan') return plansFor(support.id)
      if (kind !== 'work') return undefined
      if (used.length === 1) await expect.poll(() => bench.inbox(to)).toHaveLength(1)
      return used.length < 2 ? uses('mail.reply', reply()) : finishes(taskId)
    })
    const taskId = await bench.ask('Contesta a Inés.')
    await bench.until(taskId, 'done')
    expect(await bench.actionsOf(taskId)).toHaveLength(1)
    expect(bench.inbox(to)).toHaveLength(1)
  })

  it('goes out by itself, and it is written down all the same', async () => {
    await bench.autonomy('autonomous')
    const taskId = await bench.ask('Contesta a Inés.')
    const { approvalIds } = await bench.until(taskId, 'done')
    expect(approvalIds).toEqual([])
    const row = await bench.actionOf(taskId)
    expect(row).toMatchObject({ status: 'allowed', rule: null, outcome: 'done' })
    expect(await bench.mailsOf(row.id)).toHaveLength(1)
    const [entry, ...others] = await bench.auditOf(row.id)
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
    const { taskId, row } = await bench.proposed()
    await bench.meanwhile(async () => {
      await bench.decide(row)
      bench.world.envelope.signature = 'Otro nombre · Brisa Norte'
    })
    await expect.poll(() => bench.actionsOf(taskId)).toHaveLength(2)
    const [old, next] = await bench.actionsOf(taskId)
    expect(old).toMatchObject({ status: 'superseded', supersededBy: next?.id, outcome: null })
    expect(next).toMatchObject({
      status: 'pending',
      rule: row.rule,
      args: row.args,
      dataUsed: row.dataUsed,
      resolved: { signature: 'Otro nombre · Brisa Norte' },
    })
    expect(next?.contentHash).not.toBe(row.contentHash)
    expect([...(await bench.mailsOf(row.id)), ...(await bench.mailsOf(next?.id ?? ''))]).toEqual([])
    // What was approved is worth nothing any more.
    await expect(bench.decide(row)).rejects.toMatchObject({ code: 'conflict' })
    if (next) await bench.decide(next)
    await bench.until(taskId, 'done')
    const [mail] = await bench.mailsOf(next?.id ?? '')
    expect(mail.message.text).toContain('Otro nombre')
    expect(await bench.mailsOf(row.id)).toEqual([])
  })

  it('waits while its agent is stopped, and goes out when it is not', async () => {
    const { taskId, row } = await bench.proposed()
    await bench.halt(true)
    await bench.looksAfter(row.id, () => bench.decide(row))
    await bench.looksAfter(row.id, () => bench.wakeAction(row.id))
    expect(await bench.actionOf(taskId)).toMatchObject({ status: 'approved', outcome: null })
    expect(await bench.mailsOf(row.id)).toEqual([])
    await bench.halt(false)
    await bench.until(taskId, 'done')
    expect(await bench.mailsOf(row.id)).toHaveLength(1)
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
      () => bench.autonomy('blocked'),
      'está bloqueado',
      () => bench.autonomy('supervised'),
    ],
    [
      'it breaks half way',
      async () => {
        bench.world.beforeCarryingOut = () => Promise.reject(new TypeError('boom'))
      },
      'Ha fallado algo dentro de Parlix',
      async () => {},
    ],
  ])('is not done if %s, although it was approved', async (_what, change, why, undo) => {
    const { taskId, row } = await bench.proposed()
    await bench.meanwhile(async () => {
      await bench.decide(row)
      await change()
    })
    const { result } = await bench.until(taskId, 'done')
    await undo()
    expect(result).toContain(why)
    expect(await bench.actionOf(taskId)).toMatchObject({ status: 'approved', outcome: 'failed' })
    expect(await bench.mailsOf(row.id)).toEqual([])
    const entries = await bench.auditOf(row.id)
    expect(entries.at(-1)).toMatchObject({ action: 'action.failed' })
  })

  it('leaves nothing half done when it breaks after leaving the mail', async () => {
    const { taskId, row } = await bench.proposed()
    const real = bench.outside['mail.reply']
    if (!real) throw new Error('Falta')
    const { carryOut } = real
    await bench.meanwhile(async () => {
      await bench.decide(row)
      real.carryOut = async (tx, wanted) => {
        await carryOut(tx, wanted)
        throw new TypeError('boom')
      }
    })
    await bench.until(taskId, 'done')
    real.carryOut = carryOut
    expect(await bench.actionOf(taskId)).toMatchObject({ outcome: 'failed' })
    expect(await bench.mailsOf(row.id)).toEqual([])
  })

  it('asks a person if the gate has come to want one since it let it through', async () => {
    await bench.autonomy('autonomous')
    let times = 0
    bench.world.beforePreparing = async () => {
      times += 1
      // The first one is to propose it, and the second one to do it.
      if (times === 2) await bench.autonomy('supervised')
    }
    const taskId = await bench.ask('Contesta a Inés.')
    await bench.until(taskId, 'waiting_approval')
    const [free, asked, ...others] = await bench.actionsOf(taskId)
    expect(others).toEqual([])
    expect(free).toMatchObject({ status: 'superseded', rule: null, supersededBy: asked?.id })
    expect(asked).toMatchObject({
      status: 'pending',
      rule: 'autonomy',
      contentHash: free?.contentHash,
    })
    expect([
      ...(await bench.mailsOf(free?.id ?? '')),
      ...(await bench.mailsOf(asked?.id ?? '')),
    ]).toEqual([])
    if (asked) await bench.decide(asked)
    await bench.until(taskId, 'done')
    expect(await bench.mailsOf(asked?.id ?? '')).toHaveLength(1)
    expect(await bench.mailsOf(free?.id ?? '')).toEqual([])
  })
})
