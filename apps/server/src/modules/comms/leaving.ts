import { eq } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { recordEvent } from '../../events/index.ts'
import { asText, type Leaving } from '../../outbox/index.ts'
import { AI_NOTICE, hasBeenTold } from './answers.ts'
import type { MailFacts } from './facts.ts'
import { tellWaiting } from './on-their-way.ts'
import { mailMessage, mailThread } from './tables.ts'
import { line } from './words.ts'

/**
 * For the worker, of what answers a client. It looks at the very mail that is about to leave, and not at what was
 * approved: whatever has happened on the way, one that does not say that an AI writes it does not leave, nor does one
 * that goes to somebody else.
 */
export const leavingMail = (facts: MailFacts): Required<Leaving> => ({
  async check(tx, { id, actionId, letter }) {
    // An invitation, or something else that a person sends.
    if (actionId === null) return null
    const found = await findAnswer(tx, id)
    if (!found) return 'No se sabe a qué correo contesta, así que no sale.'
    if (letter.to !== found.thread.clientEmail) {
      return 'No va a la dirección de quien escribió, así que no sale.'
    }
    const says = letter.text.startsWith(AI_NOTICE) && letter.html.includes(asText(AI_NOTICE))
    if (says || (await hasBeenTold(tx, found.thread.id))) return null
    return 'Es lo primero que se le contesta y no dice que lo escribe una IA, así que no sale.'
  },

  sent: tellSent,
  settled: (tx) => tellWaiting(tx, facts),
})

/** That it has left, or that a person says that it had. An invitation has nobody to tell. */
export async function tellSent(tx: OrgTx, { id }: { readonly id: string }): Promise<void> {
  const found = await findAnswer(tx, id)
  if (!found) return
  const { thread, message } = found
  const { agentId, agentName, actionId, byItself } = message
  await recordEvent(tx, {
    type: 'mail.sent',
    actor: { type: 'agent', id: agentId, label: line(agentName ?? '', 120, 'Un agente') },
    target: agentId ? { type: 'agent', id: agentId } : null,
    taskId: message.taskId,
    data: {
      threadId: thread.id,
      messageId: message.id,
      to: line(thread.clientEmail, 300, 'Un cliente'),
      subject: line(message.subject, 300, 'Sin asunto'),
      approvalId: byItself ? null : actionId,
    },
  })
}

async function findAnswer(tx: OrgTx, outboxId: string) {
  const [row] = await tx
    .select({ thread: mailThread, message: mailMessage })
    .from(mailMessage)
    .innerJoin(mailThread, eq(mailThread.id, mailMessage.threadId))
    .where(eq(mailMessage.outboxId, outboxId))
  return row ?? null
}
