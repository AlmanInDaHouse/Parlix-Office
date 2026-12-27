import type { Config } from '../config.ts'
import { openClient } from './client.ts'

/**
 * Every company, for the worker, which has to look at all of them: one by one, and each with its `withOrg`.
 * It asks with a role that sees which ones there are and nothing else.
 */
export async function listCompanies(config: Config['database']): Promise<string[]> {
  const client = await openClient(config, 'worker')
  try {
    const rows = await client.query<{ id: string }>('SELECT id FROM auth.organization')
    return rows.map(({ id }) => id)
  } finally {
    await client.close()
  }
}
