import type { ApprovalDecision, HaltScope } from '@office/contracts/api'
import { and, asc, eq } from 'drizzle-orm'
import { expect } from 'vitest'
import { wakeFlow } from '../../src/flows/index.ts'
import type { OrgContext } from '../../src/http/context.ts'
import { haltAgents } from '../../src/modules/agents/halts.ts'
import { agent } from '../../src/modules/agents/tables.ts'
import { decideApproval } from '../../src/modules/approvals/index.ts'
import { action } from '../../src/modules/approvals/tables.ts'
import { auditLog } from '../../src/modules/audit/tables.ts'
import { resumeWork, tasksOfActions } from '../../src/modules/work/index.ts'
import type { Delivery } from '../../src/ports/mail.ts'
import { openFakeReply, reply } from './actions.ts'
import { finishes, openTaskBench, plansFor, reviews, uses } from './task-bench.ts'
import { agentCalled } from './work.ts'

/** The one that answers clients. */
export const support = agentCalled('Agente de atención')
export const home = support.departmentId ?? ''

type Action = typeof action.$inferSelect

/**
 * A worker, the simulated model and a `mail.reply` that only exists here, with what it takes to follow an action and
 * to get in its way.
 */
export async function openActionBench() {
  const { world, outside } = openFakeReply()
  const bench = await openTaskBench({ outside })
  const admin = await bench.test.connect('admin')

  const actionsOf = (taskId: string) =>
    bench.inCompany((tx) =>
      tx.select().from(action).where(eq(action.taskId, taskId)).orderBy(asc(action.requestedAt)),
    )
  const actionOf = async (taskId: string) => {
    const rows = await actionsOf(taskId)
    const [row] = rows
    if (!row || rows.length > 1) throw new Error(`Hay ${rows.length} acciones`)
    return row
  }
  /** How many times its flow has looked at it so far. */
  const looksAt = async (id: string) =>
    (await admin.query("SELECT FROM flow_step WHERE flow_id = $1 AND name = 'carry out'", [id]))
      .rowCount ?? 0
  /** What it has left to be sent. */
  const mailsOf = async (actionId: string) => {
    const text =
      'SELECT id, message, status, attempts, detail, unwanted FROM outbox WHERE action_id = $1'
    return (await admin.query(text, [actionId])).rows
  }
  const halt = (halted: boolean, scope: HaltScope = { type: 'agent', id: support.id }) =>
    haltAgents(bench.marta, { scope, halted, reason: null }, { resumeWork })
  const autonomy = (level: typeof agent.$inferInsert.autonomy) =>
    bench.inCompany((tx) =>
      tx.update(agent).set({ autonomy: level }).where(eq(agent.id, support.id)),
    )

  let many = 0

  return {
    ...bench,
    world,
    outside,
    admin,
    actionsOf,
    actionOf,
    halt,
    autonomy,

    /** Everything as at the start of each test, with a model that answers Inés once. */
    async reset() {
      world.isNew = true
      world.writers.clear()
      world.envelope.subject = 'Re: Aire para la oficina'
      world.envelope.to = 'ines@cliente.example'
      world.envelope.signature = 'Agente de atención · Brisa Norte'
      world.beforePreparing = async () => {}
      world.beforeCarryingOut = async () => {}
      await autonomy('supervised')
      bench.model(({ kind, used }) => {
        if (kind === 'plan') return plansFor(support.id)
        if (kind !== 'work') return undefined
        return used.length > 0
          ? finishes('He redactado la respuesta.')
          : uses('mail.reply', reply())
      })
    },

    /** What each go of the only part proposes, one thing after another, and what its review finds wrong with it. */
    going(goes: string[][], problems: string[][] = []) {
      let looked = 0
      bench.model(({ kind, used, taskId }) => {
        if (kind === 'plan') return plansFor(support.id)
        if (kind === 'review') return reviews(...(problems[looked++] ?? []))
        const go = bench.turnsOf(taskId, 'work').filter((turn) => turn.used.length === 0).length
        const body = goes[go - 1]?.[used.length]
        return body === undefined ? finishes(`Intento ${go}.`) : uses('mail.reply', reply(body))
      })
    },

    /** Somebody else each time, to tell apart what each test sends. */
    newClient() {
      const to = `cliente-${++many}@cliente.example`
      world.envelope.to = to
      return to
    },
    /** What has got to them. */
    inbox: (to: string) => bench.mail.inbox.filter((letter) => letter.to === to),
    /** The next one for them is being sent for as long as the test says. */
    slowly(to: string) {
      const begun = Promise.withResolvers<void>()
      const end = Promise.withResolvers<Delivery>()
      bench.mail.plan(to, () => {
        begun.resolve()
        return end.promise
      })
      return { begun: begun.promise, end: () => end.resolve({ outcome: 'delivered' }) }
    },

    mailsOf,
    mailOf: async (actionId: string) => (await mailsOf(actionId))[0],
    auditOf: async (actionId: string) => {
      const rows = await bench.inCompany((tx) =>
        tx
          .select()
          .from(auditLog)
          .where(and(eq(auditLog.topic, 'work')))
          .orderBy(asc(auditLog.at)),
      )
      return rows.filter(({ subject }) => subject.id === actionId)
    },

    /** One that waits for a person, with its task. */
    async proposed() {
      const taskId = await bench.ask('Contesta a Inés.')
      await bench.until(taskId, 'waiting_approval')
      return { taskId, row: await actionOf(taskId) }
    },
    decide(
      { id, contentHash }: Pick<Action, 'id' | 'contentHash'>,
      by: OrgContext = bench.marta,
      decision: 'approved' | 'rejected' = 'approved',
    ) {
      const how =
        decision === 'approved'
          ? ({ decision, note: null } as const)
          : ({ decision, note: 'No digas eso.' } as const)
      return decideApproval(by, id, { contentHash, ...how }, tasksOfActions)
    },

    decideAs: (id: string, decision: ApprovalDecision, by: OrgContext = bench.marta) =>
      decideApproval(by, id, decision, tasksOfActions),

    /** Comes back when its flow has looked again because of this. Before, nothing that it does would be seen. */
    async looksAfter(id: string, change: () => Promise<unknown>) {
      await expect.poll(() => looksAt(id)).toBeGreaterThan(0)
      const before = await looksAt(id)
      await change()
      await expect.poll(() => looksAt(id)).toBeGreaterThan(before)
    },
    /** Comes back when its task has looked at how it is because of this. */
    async advancesAfter(taskId: string, change: () => Promise<unknown>) {
      const advances = async () => {
        const text = `SELECT FROM flow_step JOIN task ON task.run_id = flow_id
          WHERE task.id = $1 AND flow_step.name = 'advance'`
        return (await admin.query(text, [taskId])).rowCount ?? 0
      }
      const before = await advances()
      await change()
      await expect.poll(advances).toBeGreaterThan(before)
    },
    /** As when its alarm rings: whoever waits for days looks again. */
    wakeAction: (id: string) =>
      bench.inCompany((tx) => wakeFlow(tx, { name: 'approvals.action' }, id)),
    /** Everything that happens to it while there is nobody to do it, and then there is. */
    async meanwhile(change: () => Promise<unknown>) {
      await bench.stopWorking()
      await change()
      await bench.startWorking()
    },
    async close() {
      await admin.end()
      await bench.close()
    },
  }
}
export type ActionBench = Awaited<ReturnType<typeof openActionBench>>
