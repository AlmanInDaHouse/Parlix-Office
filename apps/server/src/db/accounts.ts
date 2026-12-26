import pg from 'pg'
import type { Config } from '../config.ts'
import { connectionFor } from './connection.ts'

/** Companies belong to the accounts, so creating one needs the accounts role, not the app's. */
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
