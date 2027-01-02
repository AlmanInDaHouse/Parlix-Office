import type { OutgoingStatus } from '@office/contracts/api'
import { type SQL, sql } from 'drizzle-orm'
import { insist } from '../db/index.ts'
import { CUT_BEFORE_LEAVING, type Delivery, type Letter, type MailPort } from '../ports/mail.ts'
import { CANCELLED, type OutgoingBox } from './box.ts'
import type { OutgoingMessage } from './message.ts'

/** All of a try, however slowly the server takes it. */
const TRY_MS = 60_000

/** The same in every try: with it, whoever receives them says whether one of them got there. */
export const messageIdOf = (id: string) => `<${id}@parlix-office.example>`

/** What is still to be sent, and how long each one has to wait. */
export const toDo = (box: OutgoingBox) =>
  box.within(async (tx) => {
    const { rows } = await tx.execute<{ id: string; delaySeconds: number }>(sql`
      SELECT id, ${DELAY} AS "delaySeconds" FROM ${box.table}
      WHERE status IN ('pending', 'sending') AND ${box.isWorthIt} ORDER BY created_at`)
    return rows
  })

export interface Sender {
  readonly mail: MailPort
  /** From then on, whatever was half way is for whoever comes next to find out. */
  readonly over: AbortSignal
  /** Makes sure that it is not over yet. */
  check(): Promise<void>
  readonly tryMs?: number
}

/**
 * One try, from beginning to end. That it is being sent is saved before sending it, so one that is already
 * like that was cut: nobody sends it again without finding out first how it went.
 *
 * Gives the seconds until the next try, or null if there is nothing else to do for now.
 */
export async function tryToSend(
  box: OutgoingBox,
  id: string,
  { mail, over, check, tryMs = TRY_MS }: Sender,
): Promise<number | null> {
  const what = `el envío ${id}`
  const taken = await insist(what, () => take(box, id), over)
  if ('delaySeconds' in taken) return taken.delaySeconds
  const { letter, attempt, triedAt, wasCut, triedBefore } = taken

  let delivery: Delivery = { outcome: 'unknown' }
  /** Why it was held back at the last moment, if it was. */
  let heldBack: string | null = null
  // Whoever said to send it again did not know whether it had got there. Whoever receives them may know by now.
  const isThere = triedBefore !== null && (await mail.hasArrived(letter.messageId, triedBefore))
  if (isThere) delivery = { outcome: 'delivered' }
  else if (!wasCut) {
    const signal = AbortSignal.any([over, AbortSignal.timeout(tryMs)])
    delivery = await mail.send(letter, {
      signal,
      async confirm() {
        const last = await insist(what, () => lookAgain(box, id), signal)
        if (last.isUnwanted) throw new Error('Se ha cancelado mientras salía')
        heldBack = last.whyWait
        if (heldBack) throw new Error('Se ha retenido mientras salía')
        // The last thing of all, always: whatever were asked after it would give time to lose the turn, and
        // the other one would send it as well.
        await check()
        signal.throwIfAborted()
      },
    })
  }
  if (delivery.outcome === 'unknown') delivery = await findOut(mail, letter, triedAt)

  const hasLeft = delivery.outcome === 'delivered'
  const { change, delaySeconds } =
    heldBack !== null && delivery.outcome === 'postponed'
      ? keptBack(heldBack)
      : after(box, delivery, attempt, wasCut)
  const saved = await insist(what, () => close(box, id, attempt, { change, hasLeft }), over).catch(
    (error) => {
      if (hasLeft) {
        console.warn(
          `El envío ${id} ha salido y no se ha podido apuntar: lo averigua el siguiente worker.`,
        )
      }
      throw error
    },
  )
  if (hasLeft && saved !== 'as it went') {
    const what =
      saved === 'corrected'
        ? 'y otro worker lo había dado por no enviado. Ya está corregido.'
        : 'y otro worker lo estaba enviando otra vez: puede llegar dos veces.'
    console.warn(`El envío ${id} ha salido, ${what}`)
  }
  return delaySeconds
}

async function findOut(mail: MailPort, { messageId }: Letter, triedAt: Date): Promise<Delivery> {
  const hasArrived = await mail.hasArrived(messageId, triedAt)
  if (hasArrived === null) return { outcome: 'unknown' }
  return hasArrived ? { outcome: 'delivered' } : CUT_BEFORE_LEAVING
}

/**
 * Looked at when it is about to leave: a try lasts up to a minute, and meanwhile somebody may have cancelled it, or
 * stopped whoever it is from. If they do it later than that, it says that it has left.
 */
const lookAgain = (box: OutgoingBox, id: string) =>
  box.within(async (tx, { whyWait }) => {
    const { rowCount } = await tx.execute(
      sql`SELECT FROM ${box.table} WHERE id = ${id} AND ${box.isUnwanted}`,
    )
    return { isUnwanted: rowCount === 1, whyWait: await whyWait(id) }
  })

/**
 * Back to where it was, as if it had been held back from the start: that try does not count, and nobody waits for
 * any time. Whoever lets it go wakes the outbox, also if that is before this is saved.
 */
const keptBack = (reason: string) => ({
  change: sql`status = 'pending', attempts = attempts - 1, detail = left(${reason}, 500), not_before = NULL`,
  delaySeconds: null,
})

const DELAY = sql`coalesce(greatest(extract(epoch FROM not_before - now()), 0), 0)::float8`

interface Row extends Record<string, unknown> {
  message: OutgoingMessage
  status: OutgoingStatus
  attempts: number
  attemptedAt: Date | string | null
  isInsisted: boolean
  delaySeconds: number
}
type Taken =
  | {
      letter: Letter
      attempt: number
      triedAt: Date
      wasCut: boolean
      /** When the time before was, if a person has said to send it again since. */
      triedBefore: Date | null
    }
  | { delaySeconds: number | null }

/**
 * It takes it without `FOR UPDATE`: whoever tells that this one waits for somebody refers to it, and would wait for
 * this with the events of the company in hand, which this may need as well.
 */
const take = (box: OutgoingBox, id: string) =>
  box.within(async (tx, { whyWait, whyNot, settled }): Promise<Taken> => {
    const { rows } = await tx.execute<Row>(sql`
      SELECT message, status, attempts, attempted_at AS "attemptedAt",
        ${box.isInsisted} AS "isInsisted", ${DELAY} AS "delaySeconds"
      FROM ${box.table} WHERE id = ${id} FOR NO KEY UPDATE`)
    const [row] = rows
    if (!row || !['pending', 'sending'].includes(row.status)) return { delaySeconds: null }
    const { kind: _, ...message } = row.message
    const letter: Letter = { ...message, messageId: messageIdOf(id) }
    if (row.status === 'sending') {
      const triedAt = new Date(row.attemptedAt ?? 0)
      return { letter, attempt: row.attempts, triedAt, wasCut: true, triedBefore: null }
    }
    if (row.delaySeconds > 0) return { delaySeconds: row.delaySeconds }

    const reason = await whyWait(id)
    if (reason) {
      await tx.execute(sql`UPDATE ${box.table} SET detail = left(${reason}, 500) WHERE id = ${id}`)
      return { delaySeconds: null }
    }
    const wrong = await whyNot(id, letter)
    if (wrong) {
      await tx.execute(
        sql`UPDATE ${box.table} SET status = 'failed', detail = left(${wrong}, 500) WHERE id = ${id}`,
      )
      await settled()
      return { delaySeconds: null }
    }
    const now = await tx.execute<{ at: Date | string }>(sql`
      UPDATE ${box.table} SET status = 'sending', attempts = attempts + 1, attempted_at = now(),
                              not_before = NULL, detail = NULL
      WHERE id = ${id} RETURNING attempted_at AS at`)
    const triedAt = new Date(now.rows[0]?.at ?? 0)
    const triedBefore = row.isInsisted && row.attemptedAt ? new Date(row.attemptedAt) : null
    return { letter, attempt: row.attempts + 1, triedAt, wasCut: false, triedBefore }
  })

/** How the row is left, and when to try again. */
function after(box: OutgoingBox, delivery: Delivery, attempt: number, wasCut: boolean) {
  const over = (change: SQL) => ({ change, delaySeconds: null })
  if (delivery.outcome === 'delivered') {
    return over(sql`status = 'sent', sent_at = now(), detail = NULL, not_before = NULL`)
  }
  if (delivery.outcome === 'unknown') {
    const detail = 'Se cortó a medio enviar y no hay forma de saber si llegó.'
    return over(sql`status = 'doubtful', detail = ${detail}`)
  }
  const { outcome, reason } = delivery
  const wait = box.waits[attempt - 1]
  if (outcome === 'postponed' && wait !== undefined) {
    // One that was cut has already waited for somebody to come back.
    const delaySeconds = wasCut ? 0 : wait
    const notBefore = sql`now() + make_interval(secs => ${delaySeconds})`
    const change = sql`status = 'pending', detail = ${reason}, not_before = ${notBefore}`
    return { change, delaySeconds }
  }
  const detail = outcome === 'refused' ? reason : `${reason} Se ha intentado ${attempt} veces.`
  return over(sql`status = 'failed', detail = ${detail}`)
}

/**
 * Only what is still as this try left it: meanwhile, another one may have found out how it went. Says whether
 * the row tells how this try went, and whether it had to be corrected: one that had been given up, or that was going
 * to be tried again, and has left, has left. Otherwise, whoever decides would not know, or it would leave twice.
 */
const close = (
  box: OutgoingBox,
  id: string,
  attempt: number,
  { change, hasLeft }: { change: SQL; hasLeft: boolean },
) =>
  box.within(async (tx, { sent, settled }): Promise<'as it went' | 'corrected' | 'not ours'> => {
    const { rowCount } = await tx.execute(sql`
      UPDATE ${box.table} SET ${change}
      WHERE id = ${id} AND status = 'sending' AND attempts = ${attempt}`)
    if (rowCount === 1 && hasLeft) await sent(id)
    if (rowCount === 0 && hasLeft) {
      const late = await tx.execute(sql`
        UPDATE ${box.table} SET ${change}
        WHERE id = ${id} AND status NOT IN ('sending', 'sent') AND attempts = ${attempt}`)
      if (late.rowCount === 1) {
        await sent(id)
        await settled()
        return 'corrected'
      }
    }
    // It has not left, and whoever cancelled it could not say so while it was being sent.
    await tx.execute(sql`
      UPDATE ${box.table} SET status = 'discarded', detail = ${CANCELLED}, not_before = NULL
      WHERE id = ${id} AND status IN ('pending', 'failed') AND ${box.isUnwanted}`)
    await settled()
    if (rowCount === 1) return 'as it went'
    // It may be ours from before a cut: that it was saved is something that one does not get to hear.
    const same = await tx.execute(
      sql`SELECT FROM ${box.table} WHERE id = ${id} AND status = 'sent' AND attempts = ${attempt}`,
    )
    return same.rowCount === 1 ? 'as it went' : 'not ours'
  })
