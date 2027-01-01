import { eq, type SQL, sql } from 'drizzle-orm'
import { accountOutbox, LINK_LASTS } from '../accounts/tables.ts'
import type { Database, OrgTx, Outside, RawTx } from '../db/index.ts'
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

/** For people, of what somebody cancelled and has not left. */
export const CANCELLED = 'Se canceló antes de que saliera.'

/** Where messages wait: the outbox of a company or, for what comes before any, that of the accounts. */
export interface OutgoingBox {
  /** For the console. */
  readonly name: string
  readonly table: SQL
  /** A transaction that reaches this outbox and no other. */
  within<T>(
    fn: (tx: RawTx, whyWait: (id: string) => Promise<string | null>) => Promise<T>,
  ): Promise<T>
  /** Seconds to wait after each try that could not be. When they run out, it has failed. */
  readonly waits: readonly number[]
  /** Which ones are still worth sending. */
  readonly isWorthIt: SQL
  /** Which ones somebody has cancelled while they were being sent. */
  readonly isUnwanted: SQL
}

export const companyBox = (database: Database, orgId: string, hold?: Hold): OutgoingBox => ({
  name: `la bandeja de la empresa ${orgId}`,
  table: sql`${outbox}`,
  within: (fn) =>
    database.withOrg(orgId, (tx) =>
      fn(tx, async (id) => {
        if (!hold) return null
        const [row] = await tx
          .select({ id: outbox.id, actionId: outbox.actionId })
          .from(outbox)
          .where(eq(outbox.id, id))
        return row ? hold(tx, row) : null
      }),
    ),
  waits: [5, 30, 120, 600, 1800, 3600, 3600],
  isWorthIt: sql`true`,
  isUnwanted: sql`unwanted`,
})

/** Nobody goes on trying for longer than its links are good for. */
export const accountsBox = (outside: Outside): OutgoingBox => ({
  name: 'la bandeja de las cuentas',
  table: sql`${accountOutbox}`,
  within: (fn) => outside.transaction((tx) => fn(tx, async () => null)),
  waits: [5, 30, 120, 600, 1800],
  isWorthIt: sql`created_at > now() - ${LINK_LASTS}`,
  isUnwanted: sql`false`,
})
