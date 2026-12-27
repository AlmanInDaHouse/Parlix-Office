import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'

export type Transaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0]

/** A transaction that already belongs to a company. Modules never see anything else. */
export type OrgTx = Transaction & { readonly orgId: string }

/** For what is said in SQL, whoever's transaction it is. */
export type RawTx = Pick<Transaction, 'execute'>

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
  { isolationLevel = 'read committed', readOnly = false }: OrgTransactionOptions = {},
): Promise<T> {
  if (!isUuid(orgId)) throw new Error('withOrg necesita el identificador de una empresa')
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`SELECT set_config('app.org_id', ${orgId}, true)`)
      return fn(Object.assign(tx, { orgId }))
    },
    { isolationLevel, accessMode: readOnly ? 'read only' : 'read write' },
  )
}
