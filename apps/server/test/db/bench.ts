import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { expect } from 'vitest'
import {
  type Database,
  ensureOrganization,
  flowsDatabase,
  type Outside,
  openDatabase,
  openOutside,
} from '../../src/db/index.ts'
import { type Flow, startFlow, wakeFlow } from '../../src/flows/index.ts'
import { createSimulatedMail } from '../../src/ports/simulated-mail.ts'
import { startWorker, type Worker, type WorkerOptions } from '../../src/worker/index.ts'
import { notesOf } from './errand.ts'
import { idOf, nameOf, withNames } from './flow-ids.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

export const THE_TURN = "query LIKE '%parlix-office:worker%'"
/** What says, through a proxy, the connection of the turn and no other. */
export const ASKS_FOR_THE_TURN = "hashtext('parlix-office:worker')"
export const THE_LISTENER = "query = 'LISTEN work'"

/** The same flow, for which its id is the name that the test gave it. */
const byName = (flow: Flow): Flow => ({ ...flow, run: (run, id) => flow.run(run, nameOf(id)) })

/**
 * Two companies and a worker, with what it takes to see what it does and to get in its way. Here each flow goes
 * by a name: `idOf` gives the id that it has in the database.
 */
export function openBench(flows: readonly Flow[]) {
  const [ours, theirs] = [randomUUID(), randomUUID()]
  let test: TestDatabase
  let admin: pg.Client
  let dbos: pg.Client
  let dbosPid: number
  let worker: Worker | null = null
  let itsDatabase: Database | null = null
  let itsOutside: Outside | null = null

  const count = async (client: pg.Client, query: string, values: unknown[] = []) =>
    (await client.query(query, values)).rowCount ?? 0
  const notes = async () => (await notesOf(test.database, ours)).map(withNames)
  const stateOf = async ({ name }: Pick<Flow, 'name'>, id: string) => {
    const query = 'SELECT state FROM flow WHERE name = $1 AND id = $2'
    return (await admin.query(query, [name, idOf(id)])).rows[0]?.state
  }

  return {
    ours,
    theirs,
    count,
    notes,
    stateOf,

    async open() {
      test = await createTestDatabase({ flows: true })
      for (const id of [ours, theirs]) {
        await ensureOrganization(test.config, { id, name: id, slug: id })
      }
      admin = await test.connect('admin')
      dbos = await test.connect('dbos')
      dbosPid = (await dbos.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
      return { test, admin, dbos }
    },
    async close() {
      await worker?.close()
      await itsDatabase?.close()
      await itsOutside?.close()
      await test?.destroy()
    },

    async work({
      listCompanies,
      flows: others = flows,
      ...options
    }: Partial<WorkerOptions> & Partial<Pick<Outside, 'listCompanies'>> = {}) {
      // It cuts its connections when it loses its turn, and nobody else can be using them: as in main.ts.
      itsDatabase ??= openDatabase(test.config)
      itsOutside ??= openOutside(test.config)
      worker = await startWorker({
        config: test.config,
        database: itsDatabase,
        outside: { ...itsOutside, ...(listCompanies && { listCompanies }) },
        flows: others.map(byName),
        mail: createSimulatedMail(),
        askEveryMs: 50,
        // So that nobody finds out in the end what they had to hear at once. Whoever tests that says so.
        checkEveryMs: 600_000,
        ...options,
      })
    },
    async rest() {
      await worker?.close()
      worker = null
    },

    start: (flow: Pick<Flow, 'name'>, id: string, orgId = ours) =>
      test.database.withOrg(orgId, (tx) => startFlow(tx, flow, idOf(id))),
    wake: (flow: Pick<Flow, 'name'>, id: string, orgId = ours) =>
      test.database.withOrg(orgId, (tx) => wakeFlow(tx, flow, idOf(id))),
    /** How many times it has left a mark, once it is over. */
    async timesOnceOver(flow: Pick<Flow, 'name'>, id: string, label = id) {
      await expect.poll(() => stateOf(flow, id)).toBe('finished')
      return (await notes()).filter((other) => other === label).length
    },

    /** Changes what DBOS thinks of a flow. */
    inDbos: (id: string, change: string) =>
      dbos.query(
        `UPDATE dbos.workflow_status SET ${change} WHERE workflow_uuid LIKE '%/${idOf(id)}'`,
      ),
    /** Cuts connections, as when Postgres restarts. */
    cut: (which: string) =>
      count(
        admin,
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
         WHERE starts_with(datname, $1) AND pid NOT IN (pg_backend_pid(), $2) AND ${which}`,
        [test.config.name, dbosPid],
      ),
    /** How many connections the worker has with that of DBOS, the one of its turn among them. */
    openWithDbos: () =>
      count(
        admin,
        `SELECT FROM pg_stat_activity
         WHERE datname = $1 AND pid <> $2 AND backend_type = 'client backend'`,
        [flowsDatabase(test.config), dbosPid],
      ),
    /** How many are waiting for a lock. */
    blocked: () =>
      count(admin, "SELECT FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = $1", [
        test.config.name,
      ]),
  }
}
