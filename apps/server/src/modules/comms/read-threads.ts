import type { commsEndpoints, MailMessage, MailThreadCard, TaskStatus } from '@office/contracts/api'
import { and, asc, desc, eq, exists, inArray, max, type SQL, sql } from 'drizzle-orm'
import type * as z from 'zod'
import { isUuid, type OrgTx } from '../../db/index.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { isOver, type MailFacts } from './facts.ts'
import { needsPerson, outgoingIn } from './on-their-way.ts'
import { isBehind, placeOf, toPage } from './paging.ts'
import { mailMessage, mailThread, mailThreadDepartment, type ThreadRow } from './tables.ts'
import { messagesOf, readableBy } from './threads.ts'

type Query = z.output<typeof commsEndpoints.listMailThreads.query>
type Who = Pick<OrgContext, 'session'>

/** From the one that has moved last. */
export function listThreads(
  context: OrgContext,
  { cursor, limit, departmentId }: Query,
  facts: MailFacts,
): Promise<{ threads: MailThreadCard[]; nextCursor: string | null }> {
  return context.run(
    async (tx) => {
      const last = tx
        .select({ threadId: mailMessage.threadId, at: max(mailMessage.at).as('last_at') })
        .from(mailMessage)
        .groupBy(mailMessage.threadId)
        .as('last')
      const at = sql`${last.at}`
      const rows = await tx
        .select({ row: mailThread, place: placeOf(at) })
        .from(mailThread)
        .innerJoin(last, eq(last.threadId, mailThread.id))
        .where(
          and(
            readableBy(tx, context),
            departmentId === undefined ? undefined : goesThrough(tx, departmentId),
            cursor === undefined ? undefined : isBehind(cursor, at, mailThread.id),
          ),
        )
        .orderBy(desc(at), desc(mailThread.id))
        .limit(limit + 1)
      const { page, nextCursor } = toPage(rows, limit, ({ row }) => row.id)
      const threads = page.map(({ row }) => row)
      return { threads: await toCards(tx, context, threads, facts), nextCursor }
    },
    { readOnly: true, isolationLevel: 'repeatable read' },
  )
}

/** An id that is not one is just an id that nothing has. */
const goesThrough = (tx: OrgTx, departmentId: string): SQL =>
  isUuid(departmentId)
    ? exists(
        tx
          .select({ one: sql`1` })
          .from(mailThreadDepartment)
          .where(
            and(
              eq(mailThreadDepartment.threadId, mailThread.id),
              eq(mailThreadDepartment.departmentId, departmentId),
            ),
          ),
      )
    : sql`false`

/** Whoever cannot read it gets the same as if there were none: not even that is told. */
export function readThread(
  context: OrgContext,
  threadId: string,
  facts: MailFacts,
): Promise<{ thread: MailThreadCard; messages: MailMessage[] }> {
  return context.run(
    async (tx) => {
      const which = and(eq(mailThread.id, threadId), readableBy(tx, context))
      const [row] = isUuid(threadId) ? await tx.select().from(mailThread).where(which) : []
      const [thread] = row ? await toCards(tx, context, [row], facts) : []
      if (!row || !thread) {
        throw new ApiFailure('not_found', 'Ese hilo no existe, o no puedes verlo.')
      }
      const rows = await messagesOf(tx, eq(mailMessage.threadId, row.id))
      const sendings = await outgoingIn(tx, [row.id], facts)
      return { thread, messages: rows.map((one) => toMessage(row, one, sendings)) }
    },
    { readOnly: true, isolationLevel: 'repeatable read' },
  )
}

type Sendings = Awaited<ReturnType<typeof outgoingIn>>

function toMessage(
  thread: ThreadRow,
  row: typeof mailMessage.$inferSelect,
  sendings: Sendings,
): MailMessage {
  const { id, subject, text } = row
  const message = { id, subject, text, at: row.at.toISOString() }
  if (row.direction === 'in') {
    return {
      ...message,
      direction: 'in',
      from: { name: row.fromName, email: row.fromEmail ?? '' },
      attachments: row.attachments,
      // That it gives orders is known once it has been read. Why nobody answers it, or has been able to read it, is
      // something to know as well.
      warnings: [
        ...(row.reading?.givesOrders ? ['Intenta dar órdenes al agente.'] : []),
        ...row.warnings,
        ...[row.problem, row.unanswered].filter((one) => one !== null),
      ],
    }
  }
  const { agentId, agentName, actionId, byItself, outboxId } = row
  const mail = sendings.get(outboxId ?? '')?.mail
  // The database makes sure of it: an answer has all of this.
  if (!mail || !agentId || !agentName) throw new Error('No está el envío de una respuesta')
  return {
    ...message,
    direction: 'out',
    to: { name: thread.clientName, email: thread.clientEmail },
    agent: { id: agentId, name: agentName },
    approvalId: byItself ? null : actionId,
    outgoingId: mail.id,
    status: mail.status,
  }
}

async function toCards(
  tx: OrgTx,
  { session }: Who,
  rows: readonly ThreadRow[],
  facts: MailFacts,
): Promise<MailThreadCard[]> {
  const ids = rows.map(({ id }) => id)
  if (ids.length === 0) return []
  const departments = await tx
    .select()
    .from(mailThreadDepartment)
    .where(inArray(mailThreadDepartment.threadId, ids))
    .orderBy(asc(mailThreadDepartment.place))
  const messages = await headsOf(tx, ids)
  const taskIds = [...new Set(messages.flatMap(({ taskId }) => taskId ?? []))]
  const statuses = await facts.tasks.statuses(tx, taskIds)
  const readable = await facts.tasks.titles(tx, session, taskIds)
  const sendings = await outgoingIn(tx, ids, facts)
  return rows.map((row) => {
    const its = messages.filter(({ threadId }) => threadId === row.id)
    const last = its.at(-1)
    if (!last) throw new Error('Un hilo no tiene ningún mensaje')
    const taskId = its.findLast((one) => one.taskId !== null)?.taskId ?? null
    return {
      id: row.id,
      subject: row.subject,
      client: { name: row.clientName, email: row.clientEmail },
      departmentIds: departments
        .filter(({ threadId }) => threadId === row.id)
        .map(({ departmentId }) => departmentId),
      // The thread can have gone through departments that this task has not.
      taskId: taskId && readable.has(taskId) ? taskId : null,
      messageCount: its.length,
      lastMessageAt: last.at.toISOString(),
      waitingFor: waitingFor(its, statuses.get(taskId ?? ''), sendings),
    }
  })
}

/** What there is in each of these, in order, without what it says. */
const headsOf = (tx: OrgTx, threadIds: readonly string[]) =>
  tx
    .select({
      threadId: mailMessage.threadId,
      at: mailMessage.at,
      direction: mailMessage.direction,
      taskId: mailMessage.taskId,
      reading: mailMessage.reading,
      outboxId: mailMessage.outboxId,
    })
    .from(mailMessage)
    .where(inArray(mailMessage.threadId, [...threadIds]))
    .orderBy(asc(mailMessage.at), asc(mailMessage.id))

const WHILE_OPEN: Partial<Record<TaskStatus, MailThreadCard['waitingFor']>> = {
  waiting_approval: 'approval',
  waiting_person: 'person',
  stuck: 'person',
  budget_stopped: 'person',
}

/** Who has to do something for the conversation to go on. */
function waitingFor(
  its: Awaited<ReturnType<typeof headsOf>>,
  status: TaskStatus | undefined,
  sendings: Sendings,
): MailThreadCard['waitingFor'] {
  const sendingOf = ({ outboxId }: (typeof its)[number]) => sendings.get(outboxId ?? '')
  if (its.some((one) => needsPerson(sendingOf(one)))) return 'person'
  if (status && !isOver(status)) return WHILE_OPEN[status] ?? 'agent'
  // What was left unsent nobody has got.
  const last = its.findLast((one) => sendingOf(one)?.mail.status !== 'discarded')
  if (last?.direction !== 'out') return 'nobody'
  const reading = its.findLast((one) => one.reading !== null)?.reading
  return reading && reading.missing.length > 0 ? 'client' : 'nobody'
}
