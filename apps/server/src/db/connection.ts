import pg, { type ClientConfig } from 'pg'
import type { Config, DatabaseRole } from '../config.ts'

const USERS: Record<DatabaseRole, string> = {
  admin: 'postgres',
  owner: 'parlix_owner',
  app: 'parlix_app',
  auth: 'parlix_auth',
  dbos: 'parlix_dbos',
}

/** DBOS keeps its own things in its own database, which is created and deleted with ours (ADR 003). */
export const flowsDatabase = ({ name }: Config['database']) => `${name}_dbos`

/** Each role has its database; only the bootstrap, and the tests that attack, ask for another one. */
export function connectionFor(
  config: Config['database'],
  role: DatabaseRole,
  database = role === 'dbos' ? flowsDatabase(config) : config.name,
) {
  return {
    host: config.host,
    port: config.port,
    user: USERS[role],
    password: role === 'admin' ? config.adminPassword : config.password,
    database,
    application_name: `parlix-office:${role}`,
  } satisfies ClientConfig
}

/**
 * A pool that outlives a restart of Postgres. When a connection is cut, `pg` raises an error on it, and
 * one that nobody listens to kills the process.
 */
export function openPool(config: Config['database'], role: DatabaseRole, max: number): pg.Pool {
  const pool = new pg.Pool({ ...connectionFor(config, role), max })
  // Nobody was using it, and the pool replaces it.
  pool.on('error', (error) => console.warn(`Conexión de Postgres perdida: ${error.message}`))
  // Somebody was: they find out by themselves, because what they asked for fails.
  pool.on('connect', (client) => client.on('error', () => {}))
  return pool
}

/** That connection as an address, which is how DBOS wants it. */
export function flowsUrl(config: Config['database']): string {
  const { host, port, user, password, database } = connectionFor(config, 'dbos')
  const address = host.includes(':') ? `[${host}]` : host
  return `postgresql://${user}:${encodeURIComponent(password)}@${address}:${port}/${database}`
}
