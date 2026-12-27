import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import type { Config } from '../config.ts'
import { connectionFor } from './connection.ts'
import { inOrgTransaction, type OrgTransactionOptions, type OrgTx } from './org-transaction.ts'

/** A company's transaction that can also change its accounts. See `Accounts.withOrg`. */
export type AccountsTx = OrgTx & { readonly accounts: true }

/** The way in for accounts: people, sessions, memberships and invitations of every company. */
export interface Accounts {
  /** For Better Auth and for what comes before any company: which ones does this person belong to. */
  readonly db: NodePgDatabase
  /**
   * Like `withOrg` of the business database, for a change that touches the accounts and the company at
   * once: both are saved or neither is. The company's tables stay under row level security, and only
   * the few that migration 0002 grants are within reach.
   */
  withOrg<T>(
    orgId: string,
    fn: (tx: AccountsTx) => Promise<T>,
    options?: OrgTransactionOptions,
  ): Promise<T>
  close(): Promise<void>
}

export function openAccounts(config: Config['database']): Accounts {
  const pool = new pg.Pool({ ...connectionFor(config, 'auth'), max: 5 })
  pool.on('error', (error) => console.warn(`Conexión de cuentas perdida: ${error.message}`))
  const db = drizzle({ client: pool })
  return {
    db,
    withOrg: (orgId, fn, options) =>
      inOrgTransaction(
        db,
        orgId,
        (tx) => fn(Object.assign(tx, { accounts: true as const })),
        options,
      ),
    close: () => pool.end(),
  }
}

/** For the example company and the tests. People create theirs with `createCompany`. */
export async function ensureOrganization(
  config: Config['database'],
  organization: { id: string; name: string; slug: string },
) {
  const client = new pg.Client(connectionFor(config, 'auth'))
  await client.connect()
  try {
    await client.query(
      `INSERT INTO auth.organization (id, name, slug) VALUES ($1, $2, $3)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, slug = excluded.slug`,
      [organization.id, organization.name, organization.slug],
    )
  } finally {
    await client.end()
  }
}
