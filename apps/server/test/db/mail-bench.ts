import type { ApprovalDecision } from '@office/contracts/api'
import { brisaNorteMailbox, brisaNorteMails, type DemoMail } from '@office/testkit'
import { and, asc, eq } from 'drizzle-orm'
import { expect } from 'vitest'
import { decideApproval, type OutsideTools } from '../../src/modules/approvals/index.ts'
import { action } from '../../src/modules/approvals/tables.ts'
import { mailReply } from '../../src/modules/comms/index.ts'
import { mailMessage, mailThread } from '../../src/modules/comms/tables.ts'
import { tasksOfActions } from '../../src/modules/work/index.ts'
import { outbox } from '../../src/outbox/tables.ts'
import { type Arriving, createSimulatedInbox } from '../../src/ports/simulated-inbox.ts'
import { openTaskBench } from './task-bench.ts'

export const demoMail = (key: DemoMail['key']) => {
  const found = brisaNorteMails.find((mail) => mail.key === key)
  if (!found) throw new Error(`No hay ningún correo «${key}»`)
  return found
}

/**
 * The example company with its address, its clients and the real `mail.reply`. Nobody else has this address, so what
 * one test sends only gets to it.
 */
export async function openMailBench({
  waitsMs,
  outside = { 'mail.reply': mailReply },
}: {
  waitsMs?: readonly number[]
  /** For whoever needs something else that reaches outside. */
  outside?: OutsideTools
} = {}) {
  const inbox = createSimulatedInbox()
  const bench = await openTaskBench({ ...(waitsMs && { waitsMs }), outside, inbox })
  const { inCompany, marta } = bench

  const messageOf = (messageId: string, fromEmail?: string) =>
    inCompany(async (tx) => {
      const rows = await tx
        .select()
        .from(mailMessage)
        .where(
          and(
            eq(mailMessage.messageId, messageId),
            fromEmail === undefined ? undefined : eq(mailMessage.fromEmail, fromEmail),
          ),
        )
      if (rows.length > 1) throw new Error(`Hay ${rows.length} correos con el mismo id`)
      return rows[0] ?? null
    })
  const actionsOf = (taskId: string) =>
    inCompany((tx) =>
      tx.select().from(action).where(eq(action.taskId, taskId)).orderBy(asc(action.requestedAt)),
    )

  /** As it was when somebody looked at it. */
  const decideOn = async (
    { id, contentHash }: { id: string; contentHash: string },
    decision: ApprovalDecision['decision'],
    note = 'Dilo de otra forma.',
  ) => {
    const said = { contentHash, note }
    const how = decision === 'approved' ? { decision, ...said } : { decision, ...said }
    await decideApproval(marta, id, how, tasksOfActions)
  }

  return {
    ...bench,
    inbox,
    messageOf,
    actionsOf,

    /** Somebody writes to the company. */
    write: (mail: Omit<Arriving, 'to'> & Partial<Pick<Arriving, 'to'>>) =>
      inbox.arrive({ to: brisaNorteMailbox, ...mail }),
    /** One of the four of `pnpm demo:mail`. */
    writes(key: DemoMail['key'], more: Partial<Arriving> = {}) {
      const { from, subject, text } = demoMail(key)
      return inbox.arrive({ to: brisaNorteMailbox, from, subject, text, ...more })
    },
    async arrived(messageId: string) {
      await expect.poll(() => messageOf(messageId)).not.toBeNull()
      const message = await messageOf(messageId)
      if (!message) throw new Error('El correo no está')
      return message
    },
    async taskOf(messageId: string) {
      const { taskId } = await this.arrived(messageId)
      if (!taskId) throw new Error('Ese correo no ha abierto ninguna tarea')
      return taskId
    },

    threads: () => inCompany((tx) => tx.select().from(mailThread)),
    messagesIn: (threadId: string) =>
      inCompany((tx) =>
        tx
          .select()
          .from(mailMessage)
          .where(eq(mailMessage.threadId, threadId))
          .orderBy(asc(mailMessage.at)),
      ),
    outbox: () => inCompany((tx) => tx.select().from(outbox)),

    /** What is waiting for somebody in this task, decided by Marta. */
    async decide(
      taskId: string,
      decision: ApprovalDecision['decision'],
      note = 'Dilo de otra forma.',
    ) {
      const pending = (await actionsOf(taskId)).filter(({ status }) => status === 'pending')
      const [row] = pending
      if (!row || pending.length > 1) throw new Error(`Esperan ${pending.length} acciones`)
      await decideOn(row, decision, note)
      return row
    },
    decideOn,
  }
}
export type MailBench = Awaited<ReturnType<typeof openMailBench>>
