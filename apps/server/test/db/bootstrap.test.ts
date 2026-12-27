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

/** Whether it gets in or, if it does not, why. */
async function enter(role: DatabaseRole, database: string) {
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
  const who = async (database: string) => ({
    owner: await enter('owner', database),
    app: await enter('app', database),
    auth: await enter('auth', database),
    dbos: await enter('dbos', database),
  })
  expect(await who(ours)).toEqual({ owner: 'entra', app: 'entra', auth: 'entra', dbos: '42501' })
  expect(await who(flows)).toEqual({ owner: '42501', app: '42501', auth: '42501', dbos: 'entra' })

  await dropLocalDatabase(config)
  for (const database of [ours, flows]) expect(await enter('admin', database)).toBe('3D000')
})

it('deletes nothing that is not the database of this product in this computer', async () => {
  for (const other of [{ name: 'postgres' }, { host: 'db.example.com' }]) {
    await expect(dropLocalDatabase({ ...config, ...other })).rejects.toThrow()
  }
})
