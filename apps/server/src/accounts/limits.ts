import { createHmac } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import type { Accounts } from '../db/index.ts'
import { ApiFailure } from '../http/failure.ts'
import { attempt } from './tables.ts'

/**
 * By address, so that one computer cannot try many accounts. By account, so that many computers cannot
 * try the same one, and so that nobody can use us to fill somebody's inbox. Whoever insists on failing
 * can keep an account from signing in for a while; sessions already open do not notice.
 */
const LIMITS = {
  'sign-in/address': { max: 20, seconds: 60 },
  'sign-in/account': { max: 10, seconds: 15 * 60 },
  'mail/address': { max: 10, seconds: 60 },
  'mail/account': { max: 5, seconds: 60 * 60 },
  // Apart from the one above: whoever invites cannot use up the confirmations of the person invited.
  'invitation/account': { max: 5, seconds: 60 * 60 },
}
type Door = keyof typeof LIMITS

export function createLimits({ db }: Pick<Accounts, 'db'>, secret: string) {
  /** Keyed, because a plain hash of an address or a mail is easy to look up. */
  const keyOf = (door: Door, who: string) =>
    createHmac('sha256', secret).update(`${door}\n${who}`).digest('base64url')

  return {
    /** Counts one more attempt, and refuses it when there have been too many. */
    async count(door: Door, who: string) {
      const { max, seconds } = LIMITS[door]
      const over = sql`${attempt.expiresAt} <= now()`
      const expiresAt = sql`now() + make_interval(secs => ${seconds})`
      const [row] = await db
        .insert(attempt)
        .values({ key: keyOf(door, who), count: 1, expiresAt })
        .onConflictDoUpdate({
          target: attempt.key,
          set: {
            count: sql`CASE WHEN ${over} THEN 1 ELSE ${attempt.count} + 1 END`,
            expiresAt: sql`CASE WHEN ${over} THEN excluded.expires_at ELSE ${attempt.expiresAt} END`,
          },
        })
        .returning({
          count: attempt.count,
          left: sql<number>`ceil(extract(epoch FROM ${attempt.expiresAt} - now()))::int`,
        })
      if (!row) throw new Error('El intento no se ha contado')
      if (row.count === 1) await this.sweep()
      if (row.count > max) {
        const whose = door.endsWith('/account') ? 'con este correo' : 'seguidos'
        throw new ApiFailure(
          'rate_limited',
          `Demasiados intentos ${whose}. Espera ${waitOf(row.left)} y vuelve a probar.`,
        )
      }
    },

    async forget(door: Door, who: string) {
      await db.delete(attempt).where(eq(attempt.key, keyOf(door, who)))
    },

    /** Rows of windows that are over. It skips the ones in use instead of waiting for them. */
    async sweep() {
      await db.execute(sql`
        DELETE FROM ${attempt} WHERE key IN (
          SELECT key FROM ${attempt} WHERE expires_at <= now() FOR UPDATE SKIP LOCKED
        )`)
    },
  }
}

const waitOf = (seconds: number) =>
  seconds > 90 ? `${Math.ceil(seconds / 60)} minutos` : `${Math.max(seconds, 2)} segundos`
