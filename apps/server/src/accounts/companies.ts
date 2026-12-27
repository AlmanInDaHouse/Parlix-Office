import type { Accounts } from '../db/accounts.ts'
import { organization } from './tables.ts'

/** Every company, for whoever has to look at all of them: one by one, and each with its `withOrg`. */
export async function listCompanies({ db }: Pick<Accounts, 'db'>): Promise<string[]> {
  const rows = await db.select({ id: organization.id }).from(organization)
  return rows.map(({ id }) => id)
}
