import { sql } from 'drizzle-orm'
import type { Accounts } from '../db/accounts.ts'
import { report } from '../report.ts'
import { accountLink, accountOutbox, attempt, LINK_LASTS, session, verification } from './tables.ts'

const HOUR_MS = 60 * 60 * 1000

const EXPIRED = sql`expires_at <= now()`
const OVER = [
  [session, EXPIRED],
  [accountLink, EXPIRED],
  [verification, EXPIRED],
  [attempt, EXPIRED],
  // Whether it left or not: it says who asked for a link, and when.
  [accountOutbox, sql`created_at <= now() - ${LINK_LASTS}`],
] as const

/**
 * Deletes what is over. A session that nobody closed would say for ever when somebody signed in, and
 * nothing here keeps when each person comes (section 12 of the brief). It leaves for the next time what
 * somebody is using, instead of waiting for it.
 */
export async function forgetExpired({ db }: { db: Pick<Accounts['db'], 'execute'> }) {
  for (const [table, isOver] of OVER) {
    await db.execute(sql`
      DELETE FROM ${table} WHERE ctid IN (
        SELECT ctid FROM ${table} WHERE ${isOver} FOR UPDATE SKIP LOCKED
      )`)
  }
}

/** Now and every hour, until it is told to stop. If it fails once, the next one does it all. */
export function forgetOnTime(accounts: Parameters<typeof forgetExpired>[0], everyMs = HOUR_MS) {
  const forget = async () => {
    try {
      await forgetExpired(accounts)
    } catch (error) {
      report('No se ha podido borrar lo que ha caducado', error)
    }
  }
  void forget()
  const timer = setInterval(forget, everyMs)
  return () => clearInterval(timer)
}
