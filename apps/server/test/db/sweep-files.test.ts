import { brisaNorte } from '@office/testkit'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { sweepFiles } from '../../src/modules/knowledge/index.ts'
import { document } from '../../src/modules/knowledge/tables.ts'
import { openMemoryStorage, type StoragePort } from '../../src/ports/storage.ts'
import { seedCompany } from '../../src/seed/demo.ts'
import { seedDemoDocuments } from '../../src/seed/demo-documents.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let test: TestDatabase
let storage: StoragePort
beforeAll(async () => {
  test = await createTestDatabase()
  storage = openMemoryStorage()
  await seedCompany(test.config, test.database, brisaNorte)
  await seedDemoDocuments(test.database, storage)
})
afterAll(() => test?.destroy())

const HOUR = 3_600_000
const { id: orgId } = brisaNorte
const filesOf = async () => (await storage.list(orgId)).map(({ fileId }) => fileId).toSorted()
const sweep = (now: Date) =>
  sweepFiles({ database: test.database, storage, listCompanies: async () => [orgId] }, now)

it('throws away what no document has, once it is sure that none is about to have it', async () => {
  const rows = await test.database.withOrg(orgId, (tx) =>
    tx.select({ fileId: document.fileId }).from(document),
  )
  const kept = rows.map(({ fileId }) => fileId).toSorted()
  // As when the process dies after keeping a file and before saving its document.
  const orphan = await storage.put(orgId, new TextEncoder().encode('de nadie'))

  await sweep(new Date())
  expect(await filesOf()).toEqual([...kept, orphan].toSorted())
  await sweep(new Date(Date.now() + 2 * HOUR))
  expect(await filesOf()).toEqual(kept)
  expect(kept.length).toBeGreaterThan(3)
})

it('goes on with the others when one cannot be thrown away', async () => {
  const [stuck, other] = [
    await storage.put(orgId, new Uint8Array([1])),
    await storage.put(orgId, new Uint8Array([2])),
  ]
  const stubborn: StoragePort = {
    ...storage,
    async remove(company, fileId) {
      if (fileId === stuck) throw new Error('está abierto')
      await storage.remove(company, fileId)
    },
  }
  const listCompanies = async () => [orgId]
  const later = new Date(Date.now() + 2 * HOUR)
  await sweepFiles({ database: test.database, storage: stubborn, listCompanies }, later)
  expect(await filesOf()).toContain(stuck)
  expect(await filesOf()).not.toContain(other)
})
