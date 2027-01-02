import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { readMigrations } from '../../src/db/migrate.ts'
import { templateName } from '../db/harness.ts'

// The databases of the tests are copied from one that is only made again when its name changes. With the one of
// before, what is being tested is not what is in the migrations.

it('is another template as soon as any of the migrations changes, also the first one', () => {
  const all = readMigrations()
  const checksum = createHash('sha256').update('otra cosa').digest('hex')
  const names = all.map((_, changed) =>
    templateName(all.map((one, index) => (index === changed ? { ...one, checksum } : one))),
  )
  expect(new Set([templateName(all), ...names]).size).toBe(all.length + 1)
  // Postgres cuts longer names, and then two of them could be the same one. The one of DBOS adds something to it.
  expect(templateName(all).length).toBeLessThanOrEqual(55)
})
