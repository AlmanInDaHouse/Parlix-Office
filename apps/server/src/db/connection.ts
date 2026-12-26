import type { ClientConfig } from 'pg'
import type { Config, DatabaseRole } from '../config.ts'

const USERS: Record<DatabaseRole, string> = {
  admin: 'postgres',
  owner: 'parlix_owner',
  app: 'parlix_app',
  auth: 'parlix_auth',
}

/** `database` defaults to the product's own; only the bootstrap asks for a different one. */
export function connectionFor(
  config: Config['database'],
  role: DatabaseRole,
  database = config.name,
): ClientConfig {
  return {
    host: config.host,
    port: config.port,
    user: USERS[role],
    password: role === 'admin' ? config.adminPassword : config.password,
    database,
    application_name: `parlix-office:${role}`,
  }
}
