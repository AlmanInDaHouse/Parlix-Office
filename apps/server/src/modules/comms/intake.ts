import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { recordEvent } from '../../events/index.ts'
import type { Envelope, Opened } from '../../ports/inbox.ts'
import { tidy } from '../knowledge/index.ts'
import { listPersonCards } from '../people/index.ts'
import { ADDRESS_MAX, addressOf, whyUnanswered } from './automatic.ts'
import { htmlToText } from './html.ts'
import { findReader } from './mailbox.ts'
import { mailbox, mailMessage, mailThread } from './tables.ts'
import { takeThreadThrough, threadItAnswers } from './threads.ts'
import { warningsOf } from './warnings.ts'
import { answeredBy, line, messageIdFrom, storable } from './words.ts'

/** What this has to ask of the tasks. It does not know them, because work is done with it. */
export interface TasksOfMail {
  /**
   * The task that a mail of this thread is for: the one that is open, which looks again at how it is, or a new one.
   * Gives its id, and that department can read it.
   */
  take(tx: OrgTx, mail: { threadId: string; departmentId: string | null }): Promise<string>
}

/**
 * Takes in a mail for the company, in one go: the thread it is of, the work that it gives rise to and the fact that it
 * has come. The same one twice is one. Says whether it is new.
 *
 * Nobody has read it by then, and nobody does here: what it says is only kept. All that is decided about it is decided
 * by who sends it and by what its headers say.
 */
export async function receive(
  tx: OrgTx,
  { envelope, opened: { mail, problem } }: { envelope: Envelope; opened: Opened },
  tasks: TasksOfMail,
): Promise<boolean> {
  // One at a time in each company: two at once from the same client would give rise to two threads, or to two tasks.
  const [box] = await tx.select().from(mailbox).for('update')
  const isForUs =
    box &&
    envelope.at > box.since &&
    envelope.to.some((to) => to.trim().toLowerCase() === box.address)
  if (!isForUs) return false

  const email = storable(addressOf(mail.from)).slice(0, ADDRESS_MAX) || 'sin remitente'
  // One without an id is the same one as long as whoever keeps it says so.
  const messageId = messageIdFrom(mail.messageId) ?? `sin-id-${envelope.id}`
  const isIt = and(eq(mailMessage.messageId, messageId), eq(mailMessage.fromEmail, email))
  const known = await tx.select({ id: mailMessage.id }).from(mailMessage).where(isIt)
  if (known.length > 0) return false

  const name = storable(mail.from?.name ?? '').trim() || null
  const subject = storable(mail.subject)
  // What people would not see is not there for the agent either: both read the same.
  const text = tidy(mail.text.trim() ? mail.text : htmlToText(mail.html)).trim()
  const thread =
    (await threadItAnswers(tx, email, answeredBy(mail.headers))) ??
    (await addThread(tx, { clientEmail: email, clientName: name, subject }))
  const departmentId = (await findReader(tx))?.departmentId ?? null

  const unanswered = whyUnanswered(mail, box.address)
  const people = (await listPersonCards(tx)).map((person) => person.name)
  // The task before the thread: whoever has it in their hands may be about to take the thread through there too.
  const taskId = unanswered ? null : await tasks.take(tx, { threadId: thread.id, departmentId })
  await takeThreadThrough(tx, thread.id, departmentId)
  const id = randomUUID()
  await tx.insert(mailMessage).values({
    id,
    threadId: thread.id,
    direction: 'in',
    messageId,
    at: envelope.at,
    subject,
    text,
    fromEmail: email,
    fromName: name,
    attachments: mail.attachments.map((file) => ({ ...file, name: storable(file.name) })),
    warnings: warningsOf({ name, text, headers: mail.headers }, { people, email }),
    unanswered,
    problem,
    taskId,
  })
  await recordEvent(tx, {
    type: 'mail.received',
    actor: { type: 'external', id: null, label: line(name ?? email, 120, 'Un cliente') },
    target: departmentId ? { type: 'department', id: departmentId } : null,
    taskId,
    data: {
      threadId: thread.id,
      messageId: id,
      from: line(name ? `${name} <${email}>` : email, 300, 'Sin remitente'),
      subject: line(subject, 300, 'Sin asunto'),
    },
  })
  return true
}

async function addThread(
  tx: OrgTx,
  fields: Pick<typeof mailThread.$inferInsert, 'clientEmail' | 'clientName' | 'subject'>,
) {
  const [row] = await tx.insert(mailThread).values(fields).returning()
  if (!row) throw new Error('El hilo no se ha guardado')
  return row
}
