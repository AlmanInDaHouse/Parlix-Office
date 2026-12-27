import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type Accounts, openAccounts } from '../../src/db/accounts.ts'
import { isOutage } from '../../src/db/index.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

const orgId = randomUUID()
let test: TestDatabase
let accounts: Accounts
beforeAll(async () => {
  test = await createTestDatabase()
  accounts = openAccounts(test.config)
})
afterAll(async () => {
  await accounts?.close()
  await test?.destroy()
})

// Vitest fails if an error is left without an owner, which is what would kill the server.
it.each(['the server', 'the accounts'])(
  'a restart of Postgres half way through a transaction of %s undoes it, and nothing else',
  async (whose) => {
    const { withOrg } = whose === 'the server' ? test.database : accounts
    const admin = await test.connect('admin')
    const cutHalfWay = (
      then: (tx: Parameters<Parameters<typeof withOrg>[1]>[0]) => Promise<unknown>,
    ) =>
      withOrg(orgId, async (tx) => {
        const { rows } = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`)
        const next = then(tx)
        next.catch(() => {})
        await admin.query('SELECT pg_terminate_backend($1)', [rows[0]?.pid])
        await next
      })

    const asking = cutHalfWay((tx) => tx.execute(sql`SELECT pg_sleep(60)`))
    await expect(asking).rejects.toSatisfy(isOutage)
    // Nobody is asking for anything when it is cut, so nobody is there to be told. Whoever asks next is
    // told that the connection is no good, without any code.
    const later = cutHalfWay(async (tx) => {
      await expect.poll(async () => (await admin.query(ALIVE, [test.config.name])).rowCount).toBe(0)
      await tx.execute(sql`SELECT 1`)
    })
    await expect(later).rejects.toSatisfy(isOutage)

    const { rows } = await withOrg(orgId, (tx) => tx.execute(sql`SELECT 1 AS alive`))
    expect(rows).toEqual([{ alive: 1 }])
  },
)

const ALIVE = `SELECT FROM pg_stat_activity
  WHERE datname = $1 AND state = 'idle in transaction' AND pid <> pg_backend_pid()`
