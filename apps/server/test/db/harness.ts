import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { type Config, type DatabaseRole, loadConfig } from '../../src/config.ts'
import { connectionFor } from '../../src/db/connection.ts'
import {
  type Accounts,
  type Database,
  ensureDatabase,
  migrate,
  openAccounts,
  openDatabase,
} from '../../src/db/index.ts'
import { readMigrations } from '../../src/db/migrate.ts'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const TEST_PREFIX = 'parlix_test_'
const HOUR = 3_600_000

/**
 * Worktrees share one Postgres and each has its own migrations, so each keeps its own template. One
 * that belongs to another worktree is never a leftover: somebody may be copying it right now.
 */
const TEMPLATE_PREFIX = `parlix_template_${createHash('sha256').update(ROOT).digest('hex').slice(0, 8)}_`

function baseConfig(): Config['database'] {
  const envFile = `${ROOT}.env.local`
  if (existsSync(envFile)) process.loadEnvFile(envFile)
  return loadConfig().database
}

/** Changes with any migration, so a stale template is never used. */
function templateName() {
  const digest = readMigrations()
    .map((migration) => migration.checksum.slice(0, 12))
    .join('')
  return `${TEMPLATE_PREFIX}${digest.slice(-24)}_${readMigrations().length}`
}

async function asAdmin<T>(fn: (client: pg.Client) => Promise<T>) {
  const client = new pg.Client(connectionFor(baseConfig(), 'admin', 'postgres'))
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

/** Once per run: a migrated empty database that every test file copies in a fraction of a second. */
export async function prepareTemplate() {
  const name = templateName()
  await asAdmin(async (admin) => {
    await admin.query("SELECT pg_advisory_lock(hashtext('parlix-office:test-template'))")
    const { rows } = await admin.query<{ datname: string; ready: boolean }>(
      'SELECT datname, datistemplate AS ready FROM pg_database WHERE datname LIKE $1 OR datname LIKE $2',
      [`${TEMPLATE_PREFIX}%`, `${TEST_PREFIX}%`],
    )
    for (const row of rows) {
      if (isLeftover(row.datname, name)) await drop(admin, row.datname)
    }
    if (rows.some((row) => row.datname === name && row.ready)) return
    await drop(admin, name)
    const config = { ...baseConfig(), name }
    await ensureDatabase(config)
    await migrate(config)
    await admin.query(`ALTER DATABASE ${name} IS_TEMPLATE true`)
  })
}

/** Test databases carry the time they were created: older than an hour, nobody is using them. */
function isLeftover(database: string, currentTemplate: string) {
  if (database.startsWith(TEMPLATE_PREFIX)) return database !== currentTemplate
  const createdAt = Number.parseInt(database.slice(TEST_PREFIX.length).split('_')[0] ?? '', 36)
  return !(Date.now() - createdAt < HOUR)
}

async function drop(admin: pg.Client, name: string) {
  const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])
  if (!rowCount) return
  await admin.query(`ALTER DATABASE ${name} IS_TEMPLATE false`)
  await admin.query(`DROP DATABASE ${name} WITH (FORCE)`)
}

export interface TestDatabase {
  config: Config['database']
  database: Database
  accounts: Accounts
  /** A raw connection, to attack the database the way application code never could. */
  connect(role: DatabaseRole): Promise<pg.Client>
  destroy(): Promise<void>
}

export async function createTestDatabase(): Promise<TestDatabase> {
  const name = `${TEST_PREFIX}${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`
  await asAdmin(async (admin) => {
    await admin.query(`CREATE DATABASE ${name} TEMPLATE ${templateName()} OWNER parlix_owner`)
    await admin.query(`REVOKE CONNECT, TEMPORARY ON DATABASE ${name} FROM PUBLIC`)
    await admin.query(`GRANT CONNECT ON DATABASE ${name} TO parlix_app, parlix_auth`)
  })
  const config = { ...baseConfig(), name }
  const database = openDatabase(config)
  const accounts = openAccounts(config)
  const clients: pg.Client[] = []
  return {
    config,
    database,
    accounts,
    async connect(role) {
      const client = new pg.Client(connectionFor(config, role))
      await client.connect()
      clients.push(client)
      return client
    },
    async destroy() {
      await Promise.all(clients.map((client) => client.end()))
      await Promise.all([database.close(), accounts.close()])
      await asAdmin((admin) => drop(admin, name))
    },
  }
}
