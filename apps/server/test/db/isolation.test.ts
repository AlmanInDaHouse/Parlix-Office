import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fillAccounts, fillEveryTable } from './fixtures.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

const ours = randomUUID()
const theirs = randomUUID()
const DENIED = '42501' // insufficient_privilege: no grant, or a row that RLS refuses.

let test: TestDatabase
let app: pg.Client
let admin: pg.Client
let tables: string[]

beforeAll(async () => {
  test = await createTestDatabase()
  admin = await test.connect('admin')
  app = await test.connect('app')
  const { rows } = await admin.query<{ name: string }>(
    `SELECT relname AS name FROM pg_class
     WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p') ORDER BY relname`,
  )
  tables = rows.map((row) => row.name)
  for (const id of [ours, theirs]) {
    await fillAccounts(test, id)
    await test.database.withOrg(id, fillEveryTable)
  }
})
afterAll(() => test?.destroy())

/** Runs SQL as the server's role inside our company, always undone at the end. */
async function attack(orgId: string | null, sql: string, values: unknown[] = []) {
  await app.query('BEGIN')
  try {
    if (orgId) await app.query("SELECT set_config('app.org_id', $1, true)", [orgId])
    return await app.query(sql, values)
  } finally {
    await app.query('ROLLBACK')
  }
}

/** Rows touched, or 'denied'. Any other error is a broken test, not a defence. */
async function outcome(run: Promise<pg.QueryResult>) {
  try {
    return (await run).rowCount
  } catch (error) {
    if ((error as pg.DatabaseError).code === DENIED) return 'denied'
    throw error
  }
}

describe('every business table', () => {
  it('is protected: company column, RLS forced, one policy for everything, not owned by the app', async () => {
    const { rows } = await admin.query(`
      SELECT c.relname AS "table",
        c.relrowsecurity AND c.relforcerowsecurity AS "rls",
        c.relowner::regrole::text AS "owner",
        (SELECT a.attnotnull AND a.atttypid = 'uuid'::regtype FROM pg_attribute a
          WHERE a.attrelid = c.oid AND a.attname = 'org_id') AS "orgId",
        (SELECT json_agg(json_build_array(p.cmd, p.permissive, p.qual, p.with_check))
          FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS "policies"
      FROM pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
      ORDER BY c.relname`)
    const rule = '(org_id = app.current_org())'
    expect(rows).toEqual(
      tables.map((table) => ({
        table,
        rls: true,
        owner: 'parlix_owner',
        orgId: true,
        policies: [['ALL', 'PERMISSIVE', rule, rule]],
      })),
    )
  })

  it('links to other business tables with the company in the key', async () => {
    const { rows } = await admin.query(`
      SELECT conrelid::regclass::text AS "table", conname AS "constraint"
      FROM pg_constraint
      WHERE contype = 'f' AND connamespace = 'public'::regnamespace
        AND confrelid IN (SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace)
        AND NOT EXISTS (
          SELECT 1 FROM unnest(conkey, confkey) AS pair(here, there)
          JOIN pg_attribute h ON h.attrelid = conrelid AND h.attnum = here AND h.attname = 'org_id'
          JOIN pg_attribute t ON t.attrelid = confrelid AND t.attnum = there AND t.attname = 'org_id'
        )`)
    expect(rows).toEqual([])
  })

  // What a step breaks would come out when it is saved, as if the fault were ours, and it would be tried again
  // for ever (spec 102).
  it('checks everything at once, and leaves nothing for when it is saved', async () => {
    const { rows } = await admin.query(`
      SELECT conrelid::regclass::text AS "table", conname AS "constraint"
      FROM pg_constraint WHERE condeferrable AND connamespace = 'public'::regnamespace`)
    expect(rows).toEqual([])
  })

  it('has rows of both companies, so that the attacks below mean something', async () => {
    const empty: string[] = []
    for (const table of tables) {
      for (const orgId of [ours, theirs]) {
        const { rows } = await admin.query(`SELECT 1 FROM ${table} WHERE org_id = $1 LIMIT 1`, [
          orgId,
        ])
        if (rows.length === 0) empty.push(table)
      }
    }
    expect(empty, 'añade una fila en test/db/fixtures.ts').toEqual([])
  })

  it('shows only our rows', async () => {
    for (const table of tables) {
      const { rows } = await attack(ours, `SELECT DISTINCT org_id FROM ${table}`)
      expect(rows, table).toEqual([{ org_id: ours }])
    }
  })

  it('shows nothing when no company is set', async () => {
    for (const table of tables) {
      expect((await attack(null, `SELECT 1 FROM ${table}`)).rowCount, table).toBe(0)
    }
  })

  it('refuses to create rows for another company', async () => {
    for (const table of tables) {
      const copy = `
        INSERT INTO ${table} OVERRIDING USER VALUE
        SELECT (jsonb_populate_record(r, jsonb_build_object('org_id', $1::uuid))).*
        FROM ${table} r LIMIT 1`
      expect(await outcome(attack(ours, copy, [theirs])), table).toBe('denied')
    }
  })

  it('refuses to give our rows away', async () => {
    for (const table of tables) {
      const move = `UPDATE ${table} SET org_id = $1`
      expect(await outcome(attack(ours, move, [theirs])), table).toBe('denied')
    }
  })

  it('cannot touch or delete the rows of another company', async () => {
    for (const table of tables) {
      const update = `UPDATE ${table} SET org_id = org_id WHERE org_id = $1`
      const remove = `DELETE FROM ${table} WHERE org_id = $1`
      expect([0, 'denied'], table).toContain(await outcome(attack(ours, update, [theirs])))
      expect([0, 'denied'], table).toContain(await outcome(attack(ours, remove, [theirs])))
      expect([0, 'denied'], table).toContain(await outcome(attack(null, remove, [theirs])))
    }
  })

  it('cannot be emptied', async () => {
    for (const table of tables) {
      expect(await outcome(attack(ours, `TRUNCATE ${table} CASCADE`)), table).toBe('denied')
    }
  })
})

describe('the role of the server', () => {
  it('cannot switch RLS off, change policies or become someone else', async () => {
    const attempts = [
      'ALTER TABLE person DISABLE ROW LEVEL SECURITY',
      'DROP POLICY org_isolation ON person',
      'CREATE POLICY open ON person USING (true)',
      'SET ROLE parlix_owner',
      'SET SESSION AUTHORIZATION postgres',
      'CREATE TABLE public.loot (id int)',
    ]
    for (const sql of attempts) {
      expect(await outcome(attack(ours, sql)), sql).toBe('denied')
    }
    const { rows } = await admin.query(
      `SELECT rolname FROM pg_roles
       WHERE rolname LIKE 'parlix_%' AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb)`,
    )
    expect(rows).toEqual([])
  })

  it('cannot point to a row of another company, not even knowing its id', async () => {
    const { rows } = await admin.query<{ id: string }>(
      'SELECT id FROM department WHERE org_id = $1',
      [theirs],
    )
    const sql = `INSERT INTO agent (name, department_id, color) VALUES ('Espía', $1, '#000000')`
    await expect(attack(ours, sql, [rows[0]?.id])).rejects.toMatchObject({ code: '23503' })
  })

  it('only sees its own company, and cannot change it', async () => {
    const { rows } = await attack(ours, 'SELECT id FROM auth.organization')
    expect(rows).toEqual([{ id: ours }])
    expect(await outcome(attack(ours, "UPDATE auth.organization SET name = 'x'"))).toBe('denied')
  })

  it('keeps the company inside the transaction: the next one starts with none', async () => {
    await test.database.withOrg(ours, async () => {})
    const { rows } = await app.query("SELECT current_setting('app.org_id', true) AS org")
    expect(rows[0]?.org ?? '').toBe('')
  })
})

describe('what only grows', () => {
  it.each(['event', 'audit_log', 'floor_plan'])(
    '%s refuses changes, even to its owner',
    async (table) => {
      const owner = await test.connect('owner')
      await owner.query('BEGIN')
      await owner.query("SELECT set_config('app.org_id', $1, true)", [ours])
      for (const sql of [
        `UPDATE ${table} SET org_id = org_id`,
        `DELETE FROM ${table}`,
        `TRUNCATE ${table} CASCADE`,
      ]) {
        await owner.query('SAVEPOINT attempt')
        await expect(owner.query(sql), sql).rejects.toMatchObject({ code: DENIED })
        await owner.query('ROLLBACK TO attempt')
      }
      await owner.query('ROLLBACK')
    },
  )

  it('writes events only through app.append_event', async () => {
    const forged = `INSERT INTO event (seq, at, type, actor, data) VALUES (99, now(), 'x', '{}', '{}')`
    expect(await outcome(attack(ours, forged))).toBe('denied')
    expect(await outcome(attack(ours, 'UPDATE event_counter SET last_seq = 0'))).toBe('denied')
    const orphan = `SELECT app.append_event('x', '{}', null, null, '{}')`
    expect(await outcome(attack(null, orphan))).toBe('denied')
  })
})
