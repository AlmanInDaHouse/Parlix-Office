import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import pg from 'pg'
import type { Config } from '../config.ts'
import { connectionFor, flowsDatabase } from './connection.ts'

export interface Migration {
  name: string
  sql: string
  checksum: string
}

const MIGRATIONS_DIR = new URL('../../migrations/', import.meta.url)
const FILE_NAME = /^\d{4}_[a-z0-9_]+\.sql$/

export function readMigrations(): Migration[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => {
      if (!FILE_NAME.test(name)) throw new Error(`Nombre de migración no válido: ${name}`)
      const sql = readFileSync(new URL(name, MIGRATIONS_DIR), 'utf8').replaceAll('\r\n', '\n')
      return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') }
    })
}

async function withClient<T>(config: pg.ClientConfig, fn: (client: pg.Client) => Promise<T>) {
  const client = new pg.Client(config)
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

/** The ones that the server uses to get into ours. */
export const OURS = ['parlix_app', 'parlix_auth', 'parlix_worker']

/**
 * Creates the roles and the two databases, ours and that of DBOS, if they are missing. It is the only
 * code that connects as the superuser. None of the roles can skip RLS, the ones the server uses own
 * nothing, and the one of DBOS does not get into ours, nor any of ours into its own.
 */
export async function ensureDatabase(config: Config['database']) {
  await withClient(connectionFor(config, 'admin', 'postgres'), async (client) => {
    // Several processes may do this at once (tests, worktrees): one at a time.
    await client.query("SELECT pg_advisory_lock(hashtext('parlix-office:bootstrap'))")
    const password = client.escapeLiteral(config.password)
    for (const role of ['parlix_owner', ...OURS, 'parlix_dbos']) {
      const { rowCount } = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role])
      const options = `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD ${password}`
      await client.query(`${rowCount ? 'ALTER' : 'CREATE'} ROLE ${role} ${options}`)
    }
    for (const [name, owner] of [
      [config.name, 'parlix_owner'],
      [flowsDatabase(config), 'parlix_dbos'],
    ] as const) {
      const database = client.escapeIdentifier(name)
      const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [
        name,
      ])
      if (!rowCount) await client.query(`CREATE DATABASE ${database} OWNER ${owner}`)
      await client.query(`REVOKE CONNECT, TEMPORARY ON DATABASE ${database} FROM PUBLIC`)
    }
    await client.query(
      `GRANT CONNECT ON DATABASE ${client.escapeIdentifier(config.name)} TO ${OURS.join(', ')}`,
    )
  })
  await withClient(connectionFor(config, 'admin'), async (client) => {
    await client.query('REVOKE ALL ON SCHEMA public FROM PUBLIC')
    await client.query('GRANT ALL ON SCHEMA public TO parlix_owner')
  })
}

/** Applies what is missing, each file in its own transaction. Returns the names it has applied. */
export async function migrate(config: Config['database']): Promise<string[]> {
  return withClient(connectionFor(config, 'owner'), async (client) => {
    await client.query("SELECT pg_advisory_lock(hashtext('parlix-office:migrate'))")
    await client.query(`
      CREATE SCHEMA IF NOT EXISTS migrations;
      CREATE TABLE IF NOT EXISTS migrations.applied (
        name text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      );
    `)
    const { rows } = await client.query<{ name: string; checksum: string }>(
      'SELECT name, checksum FROM migrations.applied',
    )
    const applied = new Map(rows.map((row) => [row.name, row.checksum]))
    const done: string[] = []
    for (const migration of readMigrations()) {
      const checksum = applied.get(migration.name)
      if (checksum === migration.checksum) continue
      if (checksum) {
        throw new Error(
          `${migration.name} ya se aplicó y ha cambiado. Una migración aplicada no se toca: añade otra, o rehaz tu base de datos local con «pnpm db:reset».`,
        )
      }
      await client.query('BEGIN')
      try {
        await client.query(migration.sql)
        await client.query('INSERT INTO migrations.applied (name, checksum) VALUES ($1, $2)', [
          migration.name,
          migration.checksum,
        ])
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK')
        throw new Error(`Falla la migración ${migration.name}: ${(error as Error).message}`, {
          cause: error,
        })
      }
      done.push(migration.name)
    }
    return done
  })
}
