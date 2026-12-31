import { createHmac } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import type { Accounts } from '../db/accounts.ts'
import { ApiFailure } from '../http/failure.ts'
import { attempt } from './tables.ts'

const MINUTE = 60
const HOUR = 60 * MINUTE

interface Limit {
  max: number
  seconds: number
  says: string
  /** What else can be done, besides waiting. */
  or?: string
}
/** For the owner of an account that somebody else has been trying: waiting is not their only way in. */
const OR_ANOTHER_PASSWORD = 'o pide un enlace para elegir otra contraseña y entrar con ella'

/**
 * Each door counts what somebody could abuse. Signing in counts three things: the address, so that one
 * computer does not try many accounts; an account from an address, so that nobody guesses one; and the
 * account from everywhere, much wider, because whoever fails on purpose must not shut its owner out.
 */
const LIMITS = {
  'sign-in/address': { max: 20, seconds: MINUTE, says: 'Demasiados intentos seguidos.' },
  'sign-in/pair': {
    max: 10,
    seconds: 15 * MINUTE,
    says: 'Demasiados intentos con este correo.',
    or: OR_ANOTHER_PASSWORD,
  },
  'sign-in/account': {
    max: 100,
    seconds: 15 * MINUTE,
    says: 'Demasiados intentos con este correo.',
    or: OR_ANOTHER_PASSWORD,
  },
  'mail/address': { max: 10, seconds: MINUTE, says: 'Has pedido demasiados enlaces seguidos.' },
  // The mails are few, so that nobody fills somebody else's inbox with us.
  'mail/account': {
    max: 5,
    seconds: HOUR,
    says: 'Ya se han enviado varios enlaces a este correo. Mira también en el correo no deseado.',
  },
  'invitation/company': {
    max: 100,
    seconds: 24 * HOUR,
    says: 'Tu empresa ha enviado demasiadas invitaciones en un día.',
  },
  // Inviting and cancelling, one company could write to the same person all day.
  'invitation/inbox': {
    max: 5,
    seconds: 24 * HOUR,
    says: 'Tu empresa ya ha enviado varias invitaciones a este correo en un día.',
  },
  'company/account': {
    max: 5,
    seconds: 24 * HOUR,
    says: 'Has creado demasiadas empresas en un día.',
  },
} satisfies Record<string, Limit>
type Door = keyof typeof LIMITS

export type Limits = ReturnType<typeof createLimits>

export function createLimits(accounts: Pick<Accounts, 'db'>, secret: string) {
  /** Keyed, because a plain hash of an address or a mail is easy to look up. */
  const keyOf = (door: Door, who: string) =>
    createHmac('sha256', secret).update(`${door}\n${who}`).digest('base64url')

  return {
    /**
     * Counts one more, and refuses it when there have been too many. Inside the transaction of what it
     * counts, only what goes well counts.
     */
    async count(door: Door, who: string, db: Pick<Accounts['db'], 'insert'> = accounts.db) {
      const { max, seconds, says, or }: Limit = LIMITS[door]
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
      if (row.count > max) {
        const ways = `Espera ${waitOf(row.left)} y vuelve a probar${or ? `, ${or}` : ''}.`
        throw new ApiFailure('rate_limited', `${says} ${ways}`)
      }
    },

    async forget(door: Door, who: string) {
      await accounts.db.delete(attempt).where(eq(attempt.key, keyOf(door, who)))
    },
  }
}

/** In whole units and never short: whoever waits that long can go on. */
function waitOf(seconds: number) {
  if (seconds <= 90) return `${Math.max(seconds, 2)} segundos`
  if (seconds <= 90 * MINUTE) return `${Math.ceil(seconds / MINUTE)} minutos`
  return `${Math.ceil(seconds / HOUR)} horas`
}
