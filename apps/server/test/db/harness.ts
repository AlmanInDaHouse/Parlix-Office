import { createHash, randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { type Config, type DatabaseRole, loadConfig, loadEnvFile } from '../../src/config.ts'
import { type Accounts, openAccounts } from '../../src/db/accounts.ts'
import { connectionFor } from '../../src/db/connection.ts'
import {
  type Database,
  ensureDatabase,
  flowsDatabase,
  flowsUrl,
  migrate,
  openDatabase,
} from '../../src/db/index.ts'
import { OURS, readMigrations } from '../../src/db/migrate.ts'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const TEST_PREFIX = 'parlix_test_'
const HOUR = 3_600_000

/**
 * Worktrees share one Postgres and each has its own migrations, so each keeps its own template. One
 * that belongs to another worktree is never a leftover: somebody may be copying it right now.
 */
const TEMPLATE_PREFIX = `parlix_template_${createHash('sha256').update(ROOT).digest('hex').slice(0, 8)}_`

export function baseConfig(): Config['database'] {
  loadEnvFile(`${ROOT}.env.local`)
  return loadConfig().database
}

/** Changes with any migration, so a stale template is never used. */
export function templateName(migrations = readMigrations()) {
  const all = migrations.map(({ checksum }) => checksum).join('')
  const digest = createHash('sha256').update(all).digest('hex')
  return `${TEMPLATE_PREFIX}${digest.slice(0, 24)}_${migrations.length}`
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

/**
 * Once per run: a migrated empty database, and that of DBOS that goes with it, which every test file
 * copies in a fraction of a second.
 */
export async function prepareTemplate() {
  const name = templateName()
  const config = { ...baseConfig(), name }
  const names = [flowsDatabase(config), name]
  await asAdmin(async (admin) => {
    await admin.query("SELECT pg_advisory_lock(hashtext('parlix-office:test-template'))")
    const { rows } = await admin.query<{ datname: string; ready: boolean }>(
      'SELECT datname, datistemplate AS ready FROM pg_database WHERE datname LIKE $1 OR datname LIKE $2',
      [`${TEMPLATE_PREFIX}%`, `${TEST_PREFIX}%`],
    )
    for (const row of rows) {
      if (isLeftover(row.datname, names)) await drop(admin, row.datname)
    }
    const ready = rows.filter((row) => row.ready).map((row) => row.datname)
    if (names.every((one) => ready.includes(one))) return
    for (const one of names) await drop(admin, one)
    await ensureDatabase(config)
    await migrate(config)
    const { DBOS } = await import('@dbos-inc/dbos-sdk')
    await DBOS.migrate(flowsUrl(config))
    for (const one of names) await admin.query(`ALTER DATABASE ${one} IS_TEMPLATE true`)
  })
}

/** Test databases carry the time they were created: older than an hour, nobody is using them. */
function isLeftover(database: string, currentTemplates: string[]) {
  if (database.startsWith(TEMPLATE_PREFIX)) return !currentTemplates.includes(database)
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
  connect(role: DatabaseRole, database?: string): Promise<pg.Client>
  destroy(): Promise<void>
}

/** `flows`: with the database of DBOS too, for the tests that start a worker. */
export async function createTestDatabase({ flows = false } = {}): Promise<TestDatabase> {
  const name = `${TEST_PREFIX}${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`
  const config = { ...baseConfig(), name }
  const template = templateName()
  await asAdmin(async (admin) => {
    await admin.query(`CREATE DATABASE ${name} TEMPLATE ${template} OWNER parlix_owner`)
    await admin.query(`REVOKE CONNECT, TEMPORARY ON DATABASE ${name} FROM PUBLIC`)
    await admin.query(`GRANT CONNECT ON DATABASE ${name} TO ${OURS.join(', ')}`)
    if (!flows) return
    const [copy, original] = [flowsDatabase(config), flowsDatabase({ ...config, name: template })]
    await admin.query(`CREATE DATABASE ${copy} TEMPLATE ${original} OWNER parlix_dbos`)
    await admin.query(`REVOKE CONNECT, TEMPORARY ON DATABASE ${copy} FROM PUBLIC`)
  })
  const database = openDatabase(config)
  const accounts = openAccounts(config)
  const clients: pg.Client[] = []
  return {
    config,
    database,
    accounts,
    async connect(role, database) {
      const client = new pg.Client(connectionFor(config, role, database))
      await client.connect()
      clients.push(client)
      return client
    },
    async destroy() {
      await Promise.all(clients.map((client) => client.end()))
      await Promise.all([database.close(), accounts.close()])
      await asAdmin(async (admin) => {
        for (const one of [flowsDatabase(config), name]) await drop(admin, one)
      })
    },
  }
}
