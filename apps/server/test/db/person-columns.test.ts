import { PersonInput } from '@office/contracts/api'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let test: TestDatabase
beforeAll(async () => {
  test = await createTestDatabase()
})
afterAll(() => test?.destroy())

/**
 * Everything that is kept about a person (ADR 014). It is a closed list on purpose: there is no place in it
 * for how somebody works, how much, when they were last here or how they are, and there never will be.
 * If this fails because of a new column, the answer is hardly ever to add it here.
 */
const KEPT = {
  person: [
    'id',
    'org_id',
    'name',
    'job_title',
    'department_id',
    'schedule',
    'channel',
    'avatar',
    'user_id',
    'created_at',
    'updated_at',
  ],
  person_responsibility: ['org_id', 'person_id', 'responsibility_id'],
  // What agents do, and not what the person does.
  person_lookup: [
    'id',
    'org_id',
    'person_id',
    'agent_id',
    'agent_name',
    'task_id',
    'found_by',
    'at',
  ],
}
/** And everything that somebody can write in a record. */
const WRITTEN = {
  '': [
    'name',
    'jobTitle',
    'departmentId',
    'responsibilityIds',
    'schedule',
    'channel',
    'avatar',
    'acknowledgedFindings',
  ],
  schedule: ['timezone', 'days'],
  channel: ['kind', 'value'],
}

it('keeps of each person what is in this list and nothing else', async () => {
  const admin = await test.connect('admin')
  const { rows } = await admin.query<{ table: string; column: string }>(
    `SELECT table_name AS "table", column_name AS "column" FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name LIKE 'person%'`,
  )
  const tables = Map.groupBy(rows, ({ table }) => table)
  expect([...tables.keys()].toSorted()).toEqual(Object.keys(KEPT).toSorted())
  for (const [table, columns] of Object.entries(KEPT)) {
    const real = (tables.get(table) ?? []).map(({ column }) => column)
    expect(real.toSorted(), table).toEqual(columns.toSorted())
  }
})

it('nor does the API take anything else, inside the fields that are kept whole', () => {
  const { shape } = PersonInput
  expect(Object.keys(shape).toSorted()).toEqual(WRITTEN[''].toSorted())
  for (const key of ['schedule', 'channel'] as const) {
    expect(Object.keys(shape[key].unwrap().shape).toSorted(), key).toEqual(WRITTEN[key].toSorted())
  }
})
