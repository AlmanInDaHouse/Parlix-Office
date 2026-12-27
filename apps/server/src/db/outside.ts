import { sql } from 'drizzle-orm'
import type { Config } from '../config.ts'
import { drizzleOn, openPool } from './connection.ts'
import type { RawTx } from './org-transaction.ts'

/** What the worker needs and is of no company. It asks with a role that sees this and nothing else. */
export interface Outside {
  /** Every company, because it has to look at all of them: one by one, and at each with its `withOrg`. */
  listCompanies(): Promise<string[]>
  /** A transaction that only reaches the mail of the accounts. */
  transaction<T>(fn: (tx: RawTx) => Promise<T>): Promise<T>
  /** Like that of `Database`. */
  cut(): void
  close(): Promise<void>
}

export function openOutside(config: Config['database']): Outside {
  const connections = openPool(config, 'worker', { max: 2 })
  const db = drizzleOn(connections)
  return {
    async listCompanies() {
      const { rows } = await db.execute<{ id: string }>(sql`SELECT id FROM auth.organization`)
      return rows.map(({ id }) => id)
    },
    transaction: (fn) => db.transaction(fn),
    cut: connections.cut,
    close: () => connections.pool.end(),
  }
}
