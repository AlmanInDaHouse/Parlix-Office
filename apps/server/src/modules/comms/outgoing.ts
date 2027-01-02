import {
  can,
  type commsEndpoints,
  type OutgoingMail,
  type WaitingItem,
} from '@office/contracts/api'
import { and, desc, eq, inArray, isNotNull, isNull, or, type SQL, sql } from 'drizzle-orm'
import type * as z from 'zod'
import { isUuid, type OrgTx } from '../../db/index.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { resolveOutgoing } from '../../outbox/index.ts'
import { outbox } from '../../outbox/tables.ts'
import { writeAudit } from '../audit/index.ts'
import { type ActionOfMail, isOver, type MailFacts } from './facts.ts'
import { leavingMail } from './leaving.ts'
import { isBehind, placeOf, toPage } from './paging.ts'
import { mailMessage, mailThread } from './tables.ts'
import { readableBy } from './threads.ts'

// What leaves the company, and what has stopped on its way: a person decides what to do with it.

type Who = Pick<OrgContext, 'session'>
type Query = z.output<typeof commsEndpoints.listOutgoing.query>
type Outcome = z.output<typeof commsEndpoints.resolveOutgoing.body>['outcome']

/**
 * What comes from an action is of whoever decides about it. What comes from none is the invitation of somebody, and is
 * of whoever manages the accounts.
 */
const resolvableBy = ({ session }: Who, { actions }: MailFacts): SQL | undefined =>
  or(
    and(isNotNull(outbox.actionId), actions.isDecidable(session, outbox.actionId)),
    can(session, 'members.manage') ? isNull(outbox.actionId) : undefined,
  )
/** And an answer to a client, of whoever reads what the client has written as well: but only to look at it. */
const visibleTo = (tx: OrgTx, context: Who, facts: MailFacts): SQL | undefined =>
  or(
    resolvableBy(context, facts),
    and(isNotNull(mailThread.id), readableBy(tx, context) ?? sql`true`),
  )

const rowsOf = (tx: OrgTx, which: SQL | undefined) =>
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
type Row = Awaited<ReturnType<typeof rowsOf>>[number] & {
  /** What it comes from, when it is from an action. */
  action: ActionOfMail | null
  /** Why it waits for a person although nothing has gone wrong, for people. Null when it does not. */
  held: string | null
}

/** With what the others have to say of them. */
async function withFacts(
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

const toOutgoing = ({ mail, threadId, held }: Row): OutgoingMail => ({
  id: mail.id,
  to: mail.message.to,
  subject: mail.message.subject,
  status: mail.status,
  attempts: mail.attempts,
  detail: held ?? mail.detail,
  threadId,
  createdAt: mail.createdAt.toISOString(),
  sentAt: mail.sentAt?.toISOString() ?? null,
})

/** The links of the accounts are not here: they are of no company, and the API cannot even read them (migration 0005). */
export function listOutgoing(
  context: OrgContext,
  { cursor, limit, status }: Query,
  facts: MailFacts,
): Promise<{ mails: OutgoingMail[]; nextCursor: string | null }> {
  return context.run(
    async (tx) => {
      const which = and(
        visibleTo(tx, context, facts),
        status && eq(outbox.status, status),
        cursor === undefined ? undefined : isBehind(cursor, outbox.createdAt, outbox.id),
      )
      const rows = await rowsOf(tx, which).limit(limit + 1)
      const { page, nextCursor } = toPage(rows, limit, ({ mail }) => mail.id)
      return { mails: (await withFacts(tx, page, facts)).map(toOutgoing), nextCursor }
    },
    { readOnly: true, isolationLevel: 'repeatable read' },
  )
}

/**
 * What a person decides about one that has stopped on its way: that it did get there, to send it again or to leave it
 * unsent. Looked at with it in our hands: until then the worker, or somebody else, could be doing something with it.
 */
export function resolveMail(
  context: OrgContext,
  outgoingId: string,
  outcome: Outcome,
  facts: MailFacts,
): Promise<OutgoingMail> {
  return context.run(async (tx) => {
    const isIt = isUuid(outgoingId) ? eq(outbox.id, outgoingId) : sql`false`
    const find = async (which: SQL | undefined) =>
      (await withFacts(tx, await rowsOf(tx, and(isIt, which)), facts))[0]
    if (!(await find(visibleTo(tx, context, facts)))) {
      throw new ApiFailure('not_found', 'Ese envío no existe, o no puedes verlo.')
    }
    await tx.select({ id: outbox.id }).from(outbox).where(isIt).for('update')
    // As they are now: while they waited for their turn, they may have been left with less.
    const row = await find(resolvableBy(await context.again(tx), facts))
    if (!row) {
      throw new ApiFailure('forbidden', 'Solo puede decidirlo quien lleva ese departamento.')
    }
    const why = whyNot(row, outcome)
    if (why) throw new ApiFailure('conflict', why)
    if (!(await resolveOutgoing(tx, row.mail.id, outcome, { isHeld: row.held !== null }))) {
      throw new Error('El envío no se ha podido resolver, y lo teníamos en la mano')
    }
    if (outcome === 'sent') await leavingMail.sent(tx, row.mail)
    await writeAudit(tx, { actor: context.actor, ...toldOf(row, outcome) })
    const after = await find(undefined)
    if (!after) throw new Error('El envío no está')
    return toOutgoing(after)
  })
}

/** Why it is not for a person to decide that, or null if it is. */
function whyNot({ mail, action, held }: Row, outcome: Outcome): string | null {
  switch (mail.status) {
    case 'sent':
      return 'Ya ha salido.'
    case 'discarded':
      return 'Ya se ha descartado, y no va a salir.'
    case 'sending':
      return 'Se está enviando ahora mismo. Mira dentro de un momento cómo ha ido.'
    case 'pending':
      if (held === null) return 'Está esperando su turno, y sale solo.'
      if (outcome === 'sent') return 'Todavía no ha salido, así que no puede haber llegado.'
      if (outcome === 'retry' && (action?.isHere || mail.insisted)) {
        return 'Lo retiene una parada, y no sale hasta que se quite.'
      }
      return null
    default:
      return mail.unwanted && outcome === 'retry'
        ? 'Se canceló, y lo que se cancela no se vuelve a enviar.'
        : null
  }
}

const whatItIs = ({ mail }: Pick<Row, 'mail'>) =>
  mail.actionId === null ? 'una invitación' : 'la respuesta a un cliente'

const DONE: Record<Outcome, { action: string; text(what: string): string }> = {
  sent: { action: 'outgoing.arrived', text: (what) => `ha dicho que sí llegó ${what}` },
  retry: { action: 'outgoing.retried', text: (what) => `ha vuelto a enviar ${what}` },
  discard: { action: 'outgoing.discarded', text: (what) => `ha dejado sin enviar ${what}` },
}
/** Neither what it is about nor whom it was for: nothing can be taken out of the log. */
function toldOf(row: Row, outcome: Outcome) {
  const { mail, action, agentName, taskId } = row
  const was =
    mail.status === 'doubtful'
      ? 'No se sabía si había llegado'
      : mail.status === 'failed'
        ? 'No había salido'
        : 'Esperaba, porque su agente no podía dejarlo salir'
  return {
    topic: 'mail' as const,
    action: DONE[outcome].action,
    text: DONE[outcome].text(whatItIs(row)),
    details: [
      ...(agentName ? [{ label: 'Quién lo escribió', value: `«${agentName}»` }] : []),
      { label: 'Cómo estaba', value: was },
    ],
    subject: { type: 'outgoing', id: mail.id, label: 'Un correo' },
    departmentId: action?.departmentId ?? null,
    taskId,
    data: { was: mail.status, attempts: mail.attempts },
  }
}

/** For «te esperan»: what has stopped on its way, for whoever can decide about it. */
export const waitingInOutbox =
  (facts: MailFacts) =>
  async (tx: OrgTx, context: OrgContext): Promise<WaitingItem[]> => {
    const which = and(
      resolvableBy(context, facts),
      inArray(outbox.status, ['failed', 'doubtful', 'pending']),
      // An invitation that waits leaves by itself.
      or(isNotNull(outbox.actionId), inArray(outbox.status, ['failed', 'doubtful'])),
    )
    const rows = await withFacts(tx, await rowsOf(tx, which), facts)
    const stopped = rows.filter(needsPerson)
    const taskIds = stopped.flatMap(({ taskId }) => taskId ?? [])
    const readable = await facts.tasks.titles(tx, context.session, taskIds)
    return stopped.map((row) => {
      const { mail, action, agentId, taskId } = row
      return {
        kind: 'outgoing_mail',
        id: mail.id,
        title: TITLES[mail.status as keyof typeof TITLES](whatItIs(row)),
        detail: row.held ?? mail.detail,
        taskId: taskId && readable.has(taskId) ? taskId : null,
        desk: agentId && action?.isHere ? { type: 'agent', id: agentId } : null,
        since: (mail.attemptedAt ?? mail.createdAt).toISOString(),
        dueAt: null,
      }
    })
  }
const TITLES = {
  failed: (what: string) => `No ha podido salir ${what}`,
  doubtful: (what: string) => `No se sabe si llegó ${what}`,
  pending: (what: string) => `Está sin salir ${what}`,
}
