import { DrizzleQueryError, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { PostgresFailed } from './outage.ts'

export type Transaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0]

/** A transaction that already belongs to a company. Modules never see anything else. */
export type OrgTx = Transaction & { readonly orgId: string }

export interface OrgTransactionOptions {
  isolationLevel?: 'read committed' | 'repeatable read'
  readOnly?: boolean
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Ids arrive from outside as any text. In a query, one that is not a uuid is an error, not a miss. */
export const isUuid = (id: string) => UUID.test(id)

/** Fixes the company for as long as the transaction lasts. Row level security does the rest. */
export async function inOrgTransaction<T>(
  db: NodePgDatabase,
  orgId: string,
  fn: (tx: OrgTx) => Promise<T>,
  options: OrgTransactionOptions = {},
): Promise<T> {
  if (!isUuid(orgId)) throw new Error('withOrg necesita el identificador de una empresa')
  let hasBegun = false
  try {
    return await db.transaction(
      async (tx) => {
        await tx.execute(sql`SELECT set_config('app.org_id', ${orgId}, true)`)
        hasBegun = true
        return fn(Object.assign(tx, { orgId }))
      },
      {
        isolationLevel: options.isolationLevel ?? 'read committed',
        accessMode: options.readOnly ? 'read only' : 'read write',
      },
    )
  } catch (error) {
    // Drizzle says which query has failed. When there is no connection to ask with, nobody says that it
    // was Postgres, and `isOutage` has to know.
    if (hasBegun || error instanceof DrizzleQueryError) throw error
    throw new PostgresFailed(error)
  }
}
