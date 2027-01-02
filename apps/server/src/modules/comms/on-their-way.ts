import { and, desc, eq, inArray, isNotNull, or, type SQL } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { holdEvents, recordEvent } from '../../events/index.ts'
import { outbox } from '../../outbox/tables.ts'
import { type ActionOfMail, isOver, type MailFacts } from './facts.ts'
import { placeOf } from './paging.ts'
import { mailMessage, mailThread, mailWaiting } from './tables.ts'

// How what leaves the company is on its way, and whether it has stopped there until a person decides.

export const rowsOf = (tx: OrgTx, which: SQL | undefined) =>
  tx
    .select({
      mail: outbox,
      threadId: mailMessage.threadId,
      taskId: mailMessage.taskId,
      agentId: mailMessage.agentId,
      agentName: mailMessage.agentName,
      place: placeOf(outbox.createdAt),
    })
    .from(outbox)
    .leftJoin(mailMessage, eq(mailMessage.outboxId, outbox.id))
    .leftJoin(mailThread, eq(mailThread.id, mailMessage.threadId))
    .where(which)
    .orderBy(desc(outbox.createdAt), desc(outbox.id))
export type Row = Awaited<ReturnType<typeof rowsOf>>[number] & {
  /** What it comes from, when it is from an action. */
  action: ActionOfMail | null
  /** Why it waits for a person although nothing has gone wrong, for people. Null when it does not. */
  held: string | null
}

/** With what the others have to say of them. */
export async function withFacts(
  tx: OrgTx,
  found: Awaited<ReturnType<typeof rowsOf>>,
  { actions, tasks }: MailFacts,
): Promise<Row[]> {
  const actionIds = found.flatMap(({ mail }) => mail.actionId ?? [])
  const taskIds = found.flatMap(({ taskId }) => taskId ?? [])
  const from = await actions.of(tx, actionIds)
  const statuses = await tasks.statuses(tx, taskIds)
  return found.map((row) => {
    const action = from.get(row.mail.actionId ?? '') ?? null
    return {
      ...row,
      action,
      held: heldFor(row.mail, action, isOver(statuses.get(row.taskId ?? ''))),
    }
  })
}

/** What has been left to be sent in each of these threads, by its id. */
export async function outgoingIn(
  tx: OrgTx,
  threadIds: readonly string[],
  facts: MailFacts,
): Promise<Map<string, Row>> {
  const which = inArray(mailMessage.threadId, [...threadIds])
  const rows = await withFacts(tx, await rowsOf(tx, which), facts)
  return new Map(rows.map((row) => [row.mail.id, row]))
}

/** It has stopped on its way, and there it stays until somebody decides. */
export const needsPerson = (row: Pick<Row, 'mail' | 'held'> | undefined) =>
  row !== undefined && (['failed', 'doubtful'].includes(row.mail.status) || row.held !== null)

/**
 * Nothing has gone wrong, and it is not going to leave. Nobody lets go an agent that is not there any more: it takes a
 * person to say that it leaves all the same. One that is stopped will be let go, and its task can be cancelled
 * meanwhile; but if that is over, there is nowhere else to say that nobody wants this to leave.
 */
function heldFor(
  { status, insisted }: typeof outbox.$inferSelect,
  action: ActionOfMail | null,
  isTaskOver: boolean,
): string | null {
  if (status !== 'pending' || !action) return null
  if (!action.isHere && !insisted) {
    return 'El agente que lo escribió ya no existe. Puedes enviarlo igualmente, o descartarlo.'
  }
  if (action.isStopped && isTaskOver) {
    return 'Lo retiene una parada. Saldrá cuando se quite, si antes no lo descartas.'
  }
  return null
}

/** The only ones that can be waiting for a person: an invitation that has not gone wrong leaves by itself. */
export const MAY_WAIT = or(
  inArray(outbox.status, ['failed', 'doubtful']),
  and(eq(outbox.status, 'pending'), isNotNull(outbox.actionId)),
)

/**
 * Tells which mails have begun to wait for a person and which ones do not any more. Whoever changes anything that it
 * depends on calls it at the end, in the same transaction: how a mail is, whether its task is over, or whether its
 * agent is there and can go on. It looks at how they all are, and not at what has just changed, so nobody has to know
 * which ones that reaches, and one that somebody forgets is told by the next one.
 *
 * With the events of the company in hand, because two of those things can change at once. Otherwise each of them would
 * see the other one as it was, and nobody would tell.
 */
export async function tellWaiting(tx: OrgTx, facts: MailFacts): Promise<void> {
  const [any] = await tx.select({ id: outbox.id }).from(outbox).limit(1)
  // Most of the time there is no mail at all, and nobody has to wait for anybody.
  if (!any) return
  await holdEvents(tx)
  const told = new Map(
    (await tx.select().from(mailWaiting)).map(({ outboxId, why }) => [outboxId, why]),
  )
  const which = or(MAY_WAIT, inArray(outbox.id, [...told.keys()]))
  for (const row of await withFacts(tx, await rowsOf(tx, which), facts)) {
    const { mail, action, agentId, taskId } = row
    const why = needsPerson(row) ? (row.held ?? mail.status) : null
    if (why === (told.get(mail.id) ?? null)) continue
    if (why === null) await tx.delete(mailWaiting).where(eq(mailWaiting.outboxId, mail.id))
    else {
      await tx
        .insert(mailWaiting)
        .values({ outboxId: mail.id, why })
        .onConflictDoUpdate({ target: [mailWaiting.orgId, mailWaiting.outboxId], set: { why } })
    }
    await recordEvent(tx, {
      type: 'mail.changed',
      // Not whoever decided about it: see its contract.
      actor: { type: 'system', id: null, label: 'Parlix Office' },
      target: agentId && action?.isHere ? { type: 'agent', id: agentId } : null,
      taskId,
      data: { outgoingId: mail.id },
    })
  }
}
