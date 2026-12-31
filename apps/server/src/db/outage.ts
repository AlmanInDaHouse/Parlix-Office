import { setTimeout as wait } from 'node:timers/promises'
import { DrizzleQueryError } from 'drizzle-orm'
import pg from 'pg'
import { complainer, reasonsOf, report } from '../report.ts'

/** Says that it was Postgres who failed, when it is not Drizzle who asks. */
export class PostgresFailed extends Error {
  constructor(cause: unknown) {
    super('Falla Postgres', { cause })
  }
}

export async function askPostgres<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    throw new PostgresFailed(error)
  }
}

/** What Postgres says: connection lost, no room, its disk, stopping, starting, and turns lost to others. */
const PASSING = /^(08|53|58|57P0[1-3]$|40001$|40P01$)/
/** What the system and `pg` say of a connection that is not there, or that was cut some time ago. */
const NO_CONNECTION = /^(ECONN|EPIPE$|ETIMEDOUT$|EHOSTUNREACH$|ENETUNREACH$)/
const CUT = /^(Connection terminated|Client .* is not queryable$|timeout expired$)/

/**
 * Whether Postgres has failed for a reason that passes by itself, so that the same can be asked again. The
 * same words about any other server are not: whoever asked it has to know that it does not answer.
 */
export function isOutage(error: unknown): boolean {
  let isOfPostgres = false
  for (const reason of reasonsOf(error)) {
    if (!(reason instanceof Error)) return false
    const code = String((reason as { code?: unknown }).code ?? '')
    if (reason instanceof pg.DatabaseError) return PASSING.test(code)
    if (isOfPostgres && (NO_CONNECTION.test(code) || CUT.test(reason.message))) return true
    isOfPostgres ||= reason instanceof DrizzleQueryError || reason instanceof PostgresFailed
  }
  return false
}

/**
 * For whoever cannot give up because Postgres is restarting: does it again until it works, until it fails
 * for good or until it is told to stop. It may have been saved before the cut, so it has to be something
 * that can be repeated. What is for good is anything else, unless whoever asks knows better: then it is
 * said, and tried again each time later.
 *
 * `what` is what does not go on meanwhile, for the console.
 */
export async function insist<T>(
  what: string,
  work: () => Promise<T>,
  stop: AbortSignal,
  isForGood = (error: unknown) => !isOutage(error),
): Promise<T> {
  const complain = complainer(`La base de datos sigue fallando con ${what}, y se vuelve a intentar`)
  for (let tries = 1; ; tries++) {
    stop.throwIfAborted()
    try {
      return await work()
    } catch (error) {
      if (stop.aborted || isForGood(error)) throw error
      const isKnown = isOutage(error)
      if (isKnown) complain(error)
      else report(`Algo falla en la base de datos con ${what}, y se vuelve a intentar`, error)
      await wait(Math.min(50 * 2 ** tries, isKnown ? 5000 : 300_000), undefined, {
        signal: stop,
      }).catch(() => {})
    }
  }
}
