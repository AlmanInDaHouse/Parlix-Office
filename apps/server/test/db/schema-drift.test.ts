import { readdirSync } from 'node:fs'
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from './harness.ts'

/** Migrations are SQL and queries are Drizzle. This is what keeps one from drifting from the other. */
const SOURCE = new URL('../../src/', import.meta.url)
const files = readdirSync(SOURCE, { recursive: true, encoding: 'utf8' }).filter((file) =>
  file.endsWith('tables.ts'),
)
const exported: unknown[] = (
  await Promise.all(files.map((file) => import(new URL(file.replaceAll('\\', '/'), SOURCE).href)))
).flatMap((module) => Object.values(module as object))
const declared = exported.filter((value) => value instanceof PgTable).map(getTableConfig)

let test: TestDatabase
beforeAll(async () => {
  test = await createTestDatabase()
})
afterAll(() => test?.destroy())

it('declares in Drizzle exactly the columns the database has', async () => {
  const admin = await test.connect('admin')
  const { rows } = await admin.query<{
    table: string
    column: string
    type: string
    required: boolean
  }>(`
    SELECT c.relnamespace::regnamespace || '.' || c.relname AS "table", a.attname AS "column",
      format_type(a.atttypid, a.atttypmod) AS "type", a.attnotnull AS "required"
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
    WHERE c.relnamespace IN ('public'::regnamespace, 'auth'::regnamespace)
      AND c.relkind = 'r' AND a.attnum > 0
      AND NOT a.attisdropped`)
  const normalize = (type: string) =>
    type.replaceAll(' ', '').replace('timestampwithtimezone', 'timestamptz').toLowerCase()

  expect(declared.length, 'no se ha encontrado ninguna tabla declarada').toBeGreaterThan(15)
  for (const table of declared) {
    const name = `${table.schema ?? 'public'}.${table.name}`
    const real = rows
      .filter((row) => row.table === name)
      .map((row) => `${row.column} ${normalize(row.type)}${row.required ? ' not null' : ''}`)
      .sort()
    const ours = table.columns
      .map(
        (column) =>
          `${column.name} ${normalize(column.getSQLType())}${column.notNull || column.primary ? ' not null' : ''}`,
      )
      .sort()
    expect(ours, name).toEqual(real)
  }
})
