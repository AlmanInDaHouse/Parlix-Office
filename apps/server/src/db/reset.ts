import pg from 'pg'
import type { Config } from '../config.ts'
import { connectionFor } from './connection.ts'

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])

/** Only for the development database of this computer; anywhere else it refuses. */
export async function dropLocalDatabase(config: Config['database']) {
  if (!LOCAL_HOSTS.has(config.host) || !config.name.startsWith('parlix_office')) {
    throw new Error(
      `Me niego a borrar ${config.name} en ${config.host}: no es una base local de desarrollo`,
    )
  }
  const client = new pg.Client(connectionFor(config, 'admin', 'postgres'))
  await client.connect()
  try {
    await client.query(
      `DROP DATABASE IF EXISTS ${client.escapeIdentifier(config.name)} WITH (FORCE)`,
    )
  } finally {
    await client.end()
  }
}
