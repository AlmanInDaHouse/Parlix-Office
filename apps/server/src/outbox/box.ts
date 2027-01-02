import { eq, type SQL, sql } from 'drizzle-orm'
import { accountOutbox, LINK_LASTS } from '../accounts/tables.ts'
import type { Database, OrgTx, Outside, RawTx } from '../db/index.ts'
import type { Letter } from '../ports/mail.ts'
import { outbox } from './tables.ts'

/**
 * Says why a message cannot leave yet, in Spanish for people, or null if it can. The worker asks right before
 * each try, in the transaction that takes the message, and once more when all that is missing is its last word. If
 * this throws the message waits as well.
 *
 * `actionId` is the approved action that it carries out, as whoever wrote the message said, or null when
 * it does not come from any, like an invitation.
 */
export type Hold = (
  tx: OrgTx,
  outgoing: { readonly id: string; readonly actionId: string | null },
) => Promise<string | null>

/** What another module has to say of what leaves the company, besides whether it has to wait. */
export interface Leaving {
  /**
   * Looks at a letter as it is about to leave, when nobody can change it any more. Says why it must not, in Spanish
   * for people, or null. One that must not has failed: waiting would not make it any better.
   */
  check(
    tx: OrgTx,
    outgoing: { readonly id: string; readonly actionId: string | null; readonly letter: Letter },
  ): Promise<string | null>
  /** It has left. It is written down with that, in the same transaction. */
  sent(tx: OrgTx, outgoing: { readonly id: string }): Promise<void>
  /** How one is has been saved, and it may have stopped there. It is the last thing in that transaction. */
  settled?(tx: OrgTx): Promise<void>
}

/** For people, of what somebody cancelled and has not left. */
export const CANCELLED = 'Se canceló antes de que saliera.'

/** Where messages wait: the outbox of a company or, for what comes before any, that of the accounts. */
export interface OutgoingBox {
  /** For the console. */
  readonly name: string
  readonly table: SQL
  /** A transaction that reaches this outbox and no other. */
  within<T>(fn: (tx: RawTx, others: Others) => Promise<T>): Promise<T>
  /** Seconds to wait after each try that could not be. When they run out, it has failed. */
  readonly waits: readonly number[]
  /** Which ones are still worth sending. */
  readonly isWorthIt: SQL
  /** Which ones somebody has cancelled while they were being sent. */
  readonly isUnwanted: SQL
  /** Which ones a person has said to send, whatever had happened with them until then. */
  readonly isInsisted: SQL
}

/** What everybody else has to say of one of these messages. */
interface Others {
  whyWait(id: string): Promise<string | null>
  whyNot(id: string, letter: Letter): Promise<string | null>
  sent(id: string): Promise<void>
  settled(): Promise<void>
}
const NOBODY_ELSE: Others = {
  whyWait: async () => null,
  whyNot: async () => null,
  sent: async () => {},
  settled: async () => {},
}

export const companyBox = (
  database: Database,
  orgId: string,
  hold?: Hold,
  leaving?: Leaving,
): OutgoingBox => ({
  name: `la bandeja de la empresa ${orgId}`,
  table: sql`${outbox}`,
  within: (fn) =>
    database.withOrg(orgId, (tx) => {
      const find = async (id: string) => {
        const { id: key, actionId } = outbox
        const [row] = await tx.select({ id: key, actionId }).from(outbox).where(eq(key, id))
        return row
      }
      return fn(tx, {
        async whyWait(id) {
          const row = hold && (await find(id))
          return row ? hold(tx, row) : null
        },
        async whyNot(id, letter) {
          const row = leaving && (await find(id))
          return row ? leaving.check(tx, { ...row, letter }) : null
        },
        sent: async (id) => leaving?.sent(tx, { id }),
        settled: async () => leaving?.settled?.(tx),
      })
    }),
  waits: [5, 30, 120, 600, 1800, 3600, 3600],
  isWorthIt: sql`true`,
  isUnwanted: sql`unwanted`,
  isInsisted: sql`insisted`,
})

/** Nobody goes on trying for longer than its links are good for. */
export const accountsBox = (outside: Outside): OutgoingBox => ({
  name: 'la bandeja de las cuentas',
  table: sql`${accountOutbox}`,
  within: (fn) => outside.transaction((tx) => fn(tx, NOBODY_ELSE)),
  waits: [5, 30, 120, 600, 1800],
  isWorthIt: sql`created_at > now() - ${LINK_LASTS}`,
  isUnwanted: sql`false`,
  isInsisted: sql`false`,
})
