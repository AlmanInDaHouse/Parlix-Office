import { and, asc, desc, eq, exists, inArray, type SQL } from 'drizzle-orm'
import { isUuid, type OrgTx } from '../../db/index.ts'
import type { OrgContext } from '../../http/context.ts'
import { reachOfReader } from '../knowledge/index.ts'
import { mailMessage, mailThread, mailThreadDepartment, type ThreadRow } from './tables.ts'

/**
 * Which threads somebody can read, and there is no other place that says it: whoever reads the work of any of its
 * departments. Nothing, for whoever reads all there is.
 */
export function readableBy(tx: OrgTx, context: Pick<OrgContext, 'session'>): SQL | undefined {
  const reach = reachOfReader(context)
  if (reach === null) return undefined
  const { threadId, departmentId } = mailThreadDepartment
  return exists(
    tx
      .select({ threadId })
      .from(mailThreadDepartment)
      .where(and(eq(threadId, mailThread.id), inArray(departmentId, [...reach]))),
  )
}

/** Which of these somebody could open by themselves. */
export async function threadsOpenTo(
  tx: OrgTx,
  context: Pick<OrgContext, 'session'>,
  ids: readonly string[],
): Promise<Set<string>> {
  const known = ids.filter(isUuid)
  if (known.length === 0) return new Set()
  const rows = await tx
    .select({ id: mailThread.id })
    .from(mailThread)
    .where(and(inArray(mailThread.id, known), readableBy(tx, context)))
  return new Set(rows.map(({ id }) => id))
}

/** From here on, whoever reads the work of that department reads this thread too. */
export async function takeThreadThrough(
  tx: OrgTx,
  threadId: string,
  departmentId: string | null | undefined,
): Promise<void> {
  if (departmentId) {
    await tx.insert(mailThreadDepartment).values({ threadId, departmentId }).onConflictDoNothing()
  }
}

/**
 * The thread that a mail goes on with: one with the same address, that has any of the mails that this one says that
 * it answers. Anybody can write there whatever they like, so what it says of a thread with somebody else says
 * nothing, and nobody is told that there is such a thing. What it is about does not count either.
 */
export async function threadItAnswers(
  tx: OrgTx,
  clientEmail: string,
  /** From the nearest to the furthest. */
  answered: readonly string[],
): Promise<ThreadRow | null> {
  if (answered.length === 0) return null
  const rows = await tx
    .select({ thread: mailThread, messageId: mailMessage.messageId })
    .from(mailMessage)
    .innerJoin(mailThread, eq(mailThread.id, mailMessage.threadId))
    .where(
      and(eq(mailThread.clientEmail, clientEmail), inArray(mailMessage.messageId, [...answered])),
    )
    .orderBy(desc(mailMessage.at), desc(mailMessage.id))
  for (const id of answered) {
    const found = rows.find(({ messageId }) => messageId === id)
    if (found) return found.thread
  }
  return null
}

export const messagesOf = (tx: OrgTx, which: SQL | undefined) =>
  tx.select().from(mailMessage).where(which).orderBy(asc(mailMessage.at), asc(mailMessage.id))
