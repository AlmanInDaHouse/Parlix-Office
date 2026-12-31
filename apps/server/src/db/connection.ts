import { Socket } from 'node:net'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg, { type ClientConfig, type PoolConfig } from 'pg'
import type { Config, DatabaseRole } from '../config.ts'
import { askPostgres } from './outage.ts'

const USERS: Record<DatabaseRole, string> = {
  admin: 'postgres',
  owner: 'parlix_owner',
  app: 'parlix_app',
  auth: 'parlix_auth',
  worker: 'parlix_worker',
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

export interface Connections {
  readonly pool: pg.Pool
  /**
   * Closes them all from this side, for when nobody answers there: whoever was waiting for an answer gets
   * to know that it will not come, and whoever asks next gets a new one.
   */
  cut(): void
}

/**
 * Connections that outlive a restart of Postgres. When one is cut, `pg` raises an error on it, and one that
 * nobody listens to kills the process.
 */
export function openPool(
  config: Config['database'],
  role: DatabaseRole,
  options: PoolConfig,
): Connections {
  const sockets = new Set<Socket>()
  const stream = () => {
    const socket = new Socket()
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    return socket
  }
  const pool = new pg.Pool({ ...connectionFor(config, role), ...options, stream })
  // Nobody was using it, and the pool replaces it.
  pool.on('error', (error) => console.warn(`Conexión de Postgres perdida: ${error.message}`))
  // Somebody was: they find out by themselves, because what they asked for fails. It also has to be there
  // while it goes from one to another, when the pool is not listening any more and they are not yet.
  pool.on('connect', (client) => client.on('error', () => {}))
  return {
    pool,
    cut() {
      for (const socket of sockets) socket.destroy()
    },
  }
}

/**
 * Drizzle, with those connections. By itself, it never gives back that of a transaction that cannot even
 * begin because it has just been cut, and after a few of those there are none left for anybody.
 */
export function drizzleOn({ pool }: Connections): NodePgDatabase {
  const db = drizzle({ client: pool })
  db.transaction = async (work, options) => {
    // Drizzle says when a query fails because of Postgres. This is before there is any.
    const client = await askPostgres(() => pool.connect())
    try {
      return await drizzle({ client }).transaction(work, options)
    } finally {
      client.release()
    }
  }
  return db
}

/**
 * For DBOS. With its own ones, Postgres closing one just when it goes from one to another kills the process.
 * As it does with those, whoever disappears half way through a change does not keep it locked for long.
 */
export const openFlowsPool = (config: Config['database']) =>
  openPool(config, 'dbos', { max: 5, idle_in_transaction_session_timeout: 60_000 })

/** That connection as an address, which DBOS wants as well. */
export function flowsUrl(config: Config['database']): string {
  const { host, port, user, password, database } = connectionFor(config, 'dbos')
  const address = host.includes(':') ? `[${host}]` : host
  return `postgresql://${user}:${encodeURIComponent(password)}@${address}:${port}/${database}`
}
