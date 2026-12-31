import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { afterAll, expect, it } from 'vitest'
import type { DatabaseRole } from '../../src/config.ts'
import { connectionFor } from '../../src/db/connection.ts'
import { ensureDatabase, flowsDatabase, migrate } from '../../src/db/index.ts'
import { dropLocalDatabase } from '../../src/db/reset.ts'
import { baseConfig } from './harness.ts'

/** The tests copy theirs from a template. This one is made as they are made for real. */
const config = {
  ...baseConfig(),
  name: `parlix_office_prueba_${randomBytes(4).toString('hex')}`,
}
afterAll(() => dropLocalDatabase(config))

/**
 * Whether it gets in or, if it does not, why. In Windows a busy Postgres may hang up on whoever it
 * refuses before saying why, and then it has to be asked again.
 */
async function enter(role: DatabaseRole, database: string) {
  for (let tries = 1; ; tries++) {
    const answer = await tryToEnter(role, database)
    if (answer !== 'ECONNRESET' || tries === 5) return answer
  }
}
async function tryToEnter(role: DatabaseRole, database: string) {
  const client = new pg.Client(connectionFor(config, role, database))
  try {
    await client.connect()
    return 'entra'
  } catch (error) {
    return (error as { code?: string }).code
  } finally {
    await client.end()
  }
}

it('makes our database and that of DBOS, each only for its own, and deletes both', async () => {
  await ensureDatabase(config)
  await migrate(config)
  // Whoever has them already gets no surprises.
  await ensureDatabase(config)
  expect(await migrate(config)).toEqual([])

  const [ours, flows] = [config.name, flowsDatabase(config)]
  const who = async (database: string) => {
    const roles = ['owner', 'app', 'auth', 'worker', 'dbos'] as const
    const answers = await Promise.all(roles.map((role) => enter(role, database)))
    return Object.fromEntries(roles.map((role, i) => [role, answers[i]]))
  }
  const mine = { owner: 'entra', app: 'entra', auth: 'entra', worker: 'entra' }
  expect(await who(ours)).toEqual({ ...mine, dbos: '42501' })
  const notMine = { owner: '42501', app: '42501', auth: '42501', worker: '42501' }
  expect(await who(flows)).toEqual({ ...notMine, dbos: 'entra' })

  await dropLocalDatabase(config)
  for (const database of [ours, flows]) expect(await enter('admin', database)).toBe('3D000')
  // It waits for the disk several times, and it may not be the only one.
}, 60_000)

it('deletes nothing that is not the database of this product in this computer', async () => {
  for (const other of [{ name: 'postgres' }, { host: 'db.example.com' }]) {
    await expect(dropLocalDatabase({ ...config, ...other })).rejects.toThrow()
  }
})
