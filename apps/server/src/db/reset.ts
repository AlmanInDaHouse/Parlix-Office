import pg from 'pg'
import { type Config, isLocalDatabase } from '../config.ts'
import { connectionFor, flowsDatabase } from './connection.ts'

/** Only for the development databases of this computer; anywhere else it refuses. */
export async function dropLocalDatabase(config: Config['database']) {
  if (!isLocalDatabase(config) || !config.name.startsWith('parlix_office')) {
    throw new Error(
      `Me niego a borrar ${config.name} en ${config.host}: no es una base local de desarrollo`,
    )
  }
  const client = new pg.Client(connectionFor(config, 'admin', 'postgres'))
  await client.connect()
  try {
    for (const name of [flowsDatabase(config), config.name]) {
      await client.query(`DROP DATABASE IF EXISTS ${client.escapeIdentifier(name)} WITH (FORCE)`)
    }
  } finally {
    await client.end()
  }
}
