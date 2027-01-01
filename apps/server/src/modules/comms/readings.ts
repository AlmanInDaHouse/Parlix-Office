import type { MailReading } from '@office/contracts'
import { and, eq } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { cut, tidyLine } from '../knowledge/index.ts'
import { mailMessage } from './tables.ts'
import { messagesOf } from './threads.ts'
import { READ_MAX } from './warnings.ts'

/** A mail that somebody has to answer, as the task it is for gets to know of it: nothing of what it says. */
export interface MailSoFar {
  id: string
  threadId: string
  /** What came out of reading it. Null while nobody has. */
  reading: MailReading | null
  /** For people: why it cannot be read. */
  problem: string | null
}

/** In the order in which they came. */
export async function mailsOfTask(tx: OrgTx, taskId: string): Promise<MailSoFar[]> {
  const isIn = and(eq(mailMessage.taskId, taskId), eq(mailMessage.direction, 'in'))
  return (await messagesOf(tx, isIn)).map(({ id, threadId, reading, problem }) => ({
    id,
    threadId,
    reading,
    problem,
  }))
}

/**
 * A mail word for word, for the turn that reads it and for nobody else: see `compileContext`. What came with it is
 * named, because what somebody asks for may be there and not in what they write.
 */
export async function mailToRead(
  tx: OrgTx,
  mailId: string,
): Promise<{
  threadId: string
  from: { name: string | null; email: string }
  subject: string
  text: string
}> {
  const [row] = await tx.select().from(mailMessage).where(eq(mailMessage.id, mailId))
  if (!row?.fromEmail) throw new Error('No está el correo que hay que leer')
  const { threadId, fromName, fromEmail, subject, text, attachments } = row
  const names = attachments.slice(0, 20).map(({ name }) => `- ${cut(tidyLine(name), 200)}`)
  return {
    threadId,
    from: { name: fromName && cut(fromName, 300), email: fromEmail },
    subject: cut(subject, 1000),
    text: [
      cut(text, READ_MAX) || '(No trae texto.)',
      ...(names.length > 0
        ? [`Trae estos ficheros, que nadie ha abierto:\n${names.join('\n')}`]
        : []),
    ].join('\n\n'),
  }
}

/** What everybody else gets from then on. It is read once. */
export async function saveReading(tx: OrgTx, mailId: string, reading: MailReading): Promise<void> {
  await tx.update(mailMessage).set({ reading }).where(eq(mailMessage.id, mailId))
}
