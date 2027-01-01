import { and, count, eq, gt, inArray, ne, or, sql } from 'drizzle-orm'
import { organization } from '../../accounts/tables.ts'
import type { OrgTx } from '../../db/index.ts'
import { composeSubject } from '../../outbox/index.ts'
import { outbox } from '../../outbox/tables.ts'
import { personCalled } from '../agents/index.ts'
import { cut, tidyLine } from '../knowledge/index.ts'
import { listPersonCards } from '../people/index.ts'
import { mailMessage, mailThread } from './tables.ts'

// What the code puts in every answer to a client, and how many of them there can be.

/**
 * The first thing that a client reads. There is no way to take it out: neither a setting nor what a model writes
 * (ADR 010). Always the same words, so that whoever sends the mail can tell whether they are there.
 */
export const AI_NOTICE =
  'Este mensaje lo ha escrito un asistente de inteligencia artificial, no una persona.'

/** Whether somebody has already told that to whoever is at the other end of this thread: what counts is what has left. */
export async function hasBeenTold(tx: OrgTx, threadId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: mailMessage.id })
    .from(mailMessage)
    .innerJoin(outbox, eq(outbox.id, mailMessage.outboxId))
    .where(
      and(
        eq(mailMessage.threadId, threadId),
        eq(outbox.status, 'sent'),
        sql`strpos(${outbox.message} ->> 'text', ${AI_NOTICE}) > 0`,
      ),
    )
    .limit(1)
  return row !== undefined
}

/** Whether the company has ever written to that address through an agent, in this thread or in another one. */
export async function hasWrittenTo(tx: OrgTx, clientEmail: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: mailMessage.id })
    .from(mailMessage)
    .innerJoin(mailThread, eq(mailThread.id, mailMessage.threadId))
    .innerJoin(outbox, eq(outbox.id, mailMessage.outboxId))
    .where(and(eq(mailThread.clientEmail, clientEmail), eq(outbox.status, 'sent')))
    .limit(1)
  return row !== undefined
}

/** In each thread and day. Two people do not need more; two machines would never stop. */
export const ANSWERS_A_DAY = 5

export const TOO_MANY = `Ya se le ha contestado ${ANSWERS_A_DAY} veces en un día, y puede que al otro lado haya una máquina. Míralo: si haces seguir la tarea, se le vuelve a contestar.`

/**
 * What has been left unsent does not count: nobody has got it. Of their other threads, what nobody had to let go does:
 * a machine that does not say what it answers begins another one each time, and there is no person there to stop it.
 */
export async function hasTooMany(tx: OrgTx, threadId: string): Promise<boolean> {
  const since = sql`greatest(
    clock_timestamp() - interval '1 day',
    coalesce(${mailThread.countedFrom}, '-infinity')
  )`
  const [row] = await tx
    .select({ answers: count() })
    .from(mailMessage)
    .innerJoin(mailThread, eq(mailThread.id, mailMessage.threadId))
    .innerJoin(outbox, eq(outbox.id, mailMessage.outboxId))
    .where(
      and(
        or(
          eq(mailMessage.threadId, threadId),
          and(eq(mailMessage.byItself, true), ofSameClient(tx, threadId)),
        ),
        ne(outbox.status, 'discarded'),
        gt(mailMessage.at, since),
      ),
    )
  return (row?.answers ?? 0) >= ANSWERS_A_DAY
}

/** A person has looked at it, and says that it goes on: from here they are counted again. */
export async function countAgain(tx: OrgTx, threadId: string): Promise<void> {
  if (!(await hasTooMany(tx, threadId))) return
  await tx
    .update(mailThread)
    .set({ countedFrom: sql`clock_timestamp()` })
    .where(ofSameClient(tx, threadId))
}

/** All the threads with whoever is at the other end of this one. */
const ofSameClient = (tx: OrgTx, threadId: string) =>
  inArray(
    mailThread.clientEmail,
    tx.select({ of: mailThread.clientEmail }).from(mailThread).where(eq(mailThread.id, threadId)),
  )

/** With its `Re:`, once. It is theirs, so it goes back to them as it can be read. */
export function answerTo(subject: string): string {
  const clean = tidyLine(subject)
  if (!clean) return 'Re: su mensaje'
  return composeSubject(/^re\s*:/i.test(clean) ? clean : `Re: ${clean}`)
}

/** Who signs, which is also who it is from: the agent and the company, and never somebody who works there. */
export async function signatureOf(tx: OrgTx, agentName: string): Promise<string> {
  const [row] = await tx.select({ name: organization.name }).from(organization)
  const people = (await listPersonCards(tx)).map(({ name }) => name)
  // Somebody called like that may have come after it.
  const own = personCalled(agentName, people) === null ? tidyLine(agentName) : ''
  const company = cut(tidyLine(row?.name ?? ''), 70) || 'La empresa'
  return composeSubject(`${cut(own, 70) || 'Agente de IA'} · ${company}`)
}
