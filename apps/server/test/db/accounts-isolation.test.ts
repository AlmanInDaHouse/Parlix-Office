import { randomUUID } from 'node:crypto'
import { DEFAULT_AVATAR } from '@office/contracts'
import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { member } from '../../src/accounts/tables.ts'
import { writeAudit } from '../../src/modules/audit/index.ts'
import { person } from '../../src/modules/people/tables.ts'
import { fillAccounts, fillEveryTable } from './fixtures.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

const ours = randomUUID()
const theirs = randomUUID()
const DENIED = '42501'
const BROKEN_LINK = '23503'
/** What identifies a row where it is not an `id`. */
const KEYS: Record<string, string> = { 'auth.attempt': 'key', 'auth.account_link': 'token_hash' }

let test: TestDatabase
let app: pg.Client
let auth: pg.Client
let admin: pg.Client
let accountTables: string[]
const people = new Map<string, Awaited<ReturnType<typeof fillAccounts>>>()

beforeAll(async () => {
  test = await createTestDatabase()
  admin = await test.connect('admin')
  app = await test.connect('app')
  auth = await test.connect('auth')
  const { rows } = await admin.query<{ name: string }>(
    `SELECT format('auth.%I', relname) AS name FROM pg_class
     WHERE relnamespace = 'auth'::regnamespace AND relkind IN ('r', 'p', 'v', 'm')
       AND relname <> 'organization' ORDER BY relname`,
  )
  accountTables = rows.map((row) => row.name)
  for (const orgId of [ours, theirs]) {
    people.set(orgId, await fillAccounts(test, orgId))
    await test.database.withOrg(orgId, fillEveryTable)
  }
})
afterAll(() => test?.destroy())

async function attempt(
  client: pg.Client,
  orgId: string | null,
  sql: string,
  values: unknown[] = [],
) {
  await client.query('BEGIN')
  try {
    if (orgId) await client.query("SELECT set_config('app.org_id', $1, true)", [orgId])
    const { rows, rowCount } = await client.query(sql, values)
    return { rows, rowCount, code: null }
  } catch (error) {
    const { code } = error as pg.DatabaseError
    if (!code) throw error
    return { rows: [], rowCount: null, code }
  } finally {
    await client.query('ROLLBACK')
  }
}

describe('the accounts, seen from the server role', () => {
  it('knows which tables there are, so that a new one gets attacked too', () => {
    expect(accountTables).toEqual([
      'auth.account',
      'auth.account_link',
      'auth.attempt',
      'auth.invitation',
      'auth.member',
      'auth.outbox',
      'auth.session',
      'auth."user"',
      'auth.verification',
    ])
  })

  it('cannot read, write or empty any of them, with a company or without one', async () => {
    for (const table of accountTables) {
      const key = KEYS[table] ?? 'id'
      for (const orgId of [ours, null]) {
        for (const sql of [
          `SELECT 1 FROM ${table}`,
          `INSERT INTO ${table} DEFAULT VALUES`,
          `UPDATE ${table} SET ${key} = ${key}`,
          `DELETE FROM ${table}`,
          `TRUNCATE ${table} CASCADE`,
        ]) {
          expect((await attempt(app, orgId, sql)).code, sql).toBe(DENIED)
        }
      }
    }
  })

  it('cannot take the role of the accounts, nor name a manager by itself', async () => {
    expect((await attempt(app, ours, 'SET ROLE parlix_auth')).code).toBe(DENIED)
    const { userId, departmentId } = people.get(ours) ?? {}
    const promote = 'INSERT INTO department_manager (department_id, user_id) VALUES ($1, $2)'
    expect((await attempt(app, ours, promote, [departmentId, userId])).code).toBe(DENIED)
  })
})

describe('the companies, seen from the accounts role', () => {
  it('reaches only the business tables that a change of accounts needs', async () => {
    const { rows } = await admin.query<{ table: string; can: string[] }>(`
      SELECT c.relname AS "table", array_agg(DISTINCT p.name ORDER BY p.name) AS can
      FROM pg_class c
      CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) AS p(name)
      LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
        AND (has_table_privilege('parlix_auth', c.oid, p.name)
          OR (p.name <> 'DELETE' AND p.name <> 'TRUNCATE'
            AND has_column_privilege('parlix_auth', c.oid, a.attnum, p.name)))
      GROUP BY c.relname ORDER BY c.relname`)
    expect(Object.fromEntries(rows.map((row) => [row.table, row.can.join(' ')]))).toEqual({
      agent: 'INSERT',
      agent_state: 'INSERT',
      audit_log: 'INSERT',
      department: 'SELECT',
      department_manager: 'DELETE INSERT SELECT',
      invitation_scope: 'INSERT SELECT',
      outbox: 'INSERT SELECT',
      person: 'SELECT UPDATE',
    })
  })

  it('sees no row without a company, and only its rows with one', async () => {
    for (const table of ['department', 'department_manager', 'invitation_scope', 'outbox']) {
      expect((await attempt(auth, null, `SELECT 1 FROM ${table}`)).rowCount, table).toBe(0)
      const { rows } = await attempt(auth, ours, `SELECT DISTINCT org_id FROM ${table}`)
      expect(rows, table).toEqual([{ org_id: ours }])
    }
  })

  it('sees inside a company only its accounts, even when a query forgets to ask for them', async () => {
    const [us, them] = [people.get(ours), people.get(theirs)]
    for (const [table, column] of [
      ['auth.member', 'organization_id'],
      ['auth.invitation', 'organization_id'],
      ['auth.organization', 'id'],
    ]) {
      const { rows } = await attempt(auth, ours, `SELECT DISTINCT ${column} AS org FROM ${table}`)
      expect(rows, table).toEqual([{ org: ours }])
      const outside = await attempt(auth, null, `SELECT DISTINCT ${column} FROM ${table}`)
      expect(outside.rowCount, table).toBe(2)
    }
    const steal = 'UPDATE auth.member SET organization_id = $1 WHERE user_id = $2'
    expect((await attempt(auth, ours, steal, [theirs, us?.userId])).code).toBe(DENIED)
    expect((await attempt(auth, ours, steal, [ours, them?.userId])).rowCount).toBe(0)
    const fire = 'DELETE FROM auth.member WHERE user_id = $1'
    expect((await attempt(auth, ours, fire, [them?.userId])).rowCount).toBe(0)
  })

  it('reads of a person their name, their department and their account, and nothing else', async () => {
    expect((await attempt(auth, ours, 'SELECT id, name, user_id FROM person')).code).toBeNull()
    for (const column of ['schedule', 'channel', 'job_title', 'avatar']) {
      const { code } = await attempt(auth, ours, `SELECT ${column} FROM person`)
      expect(code, column).toBe(DENIED)
    }
    expect((await attempt(auth, ours, "UPDATE person SET name = 'x'")).code).toBe(DENIED)
  })
})

describe('what links a company with its accounts', () => {
  it('admits only accounts of that same company', async () => {
    const [us, them] = [people.get(ours), people.get(theirs)]
    const link = 'UPDATE person SET user_id = $1'
    expect((await attempt(auth, ours, link, [them?.userId])).code).toBe(BROKEN_LINK)

    const manage = 'INSERT INTO department_manager (department_id, user_id) VALUES ($1, $2)'
    const strangers = [us?.departmentId, them?.userId]
    expect((await attempt(auth, ours, manage, strangers)).code).toBe(BROKEN_LINK)
    const abroad = [them?.departmentId, us?.userId]
    expect((await attempt(auth, ours, manage, abroad)).code).toBe(BROKEN_LINK)

    const scope = 'INSERT INTO invitation_scope (invitation_id, department_id) VALUES ($1, $2)'
    const foreign = [them?.invitationId, us?.departmentId]
    expect((await attempt(auth, ours, scope, foreign)).code).toBe(BROKEN_LINK)
  })

  it('goes away with the membership, whoever deletes it and wherever from', async () => {
    const orgId = randomUUID()
    const { userId, departmentId } = await fillAccounts(test, orgId)
    const personId = await test.database.withOrg(orgId, async (tx) => {
      const [row] = await tx
        .insert(person)
        .values({ name: 'Laura', userId, departmentId, avatar: DEFAULT_AVATAR })
        .returning()
      return row?.id
    })
    // No company fixed: this is how it would run from anywhere else.
    await auth.query('DELETE FROM auth.member WHERE organization_id = $1', [orgId])

    const { rows } = await admin.query('SELECT id, user_id FROM person WHERE org_id = $1', [orgId])
    expect(rows).toEqual([{ id: personId, user_id: null }])
    const managers = await admin.query('SELECT 1 FROM department_manager WHERE org_id = $1', [
      orgId,
    ])
    expect(managers.rowCount).toBe(0)
  })
})

describe('accounts.withOrg', () => {
  it('changes the account and the company together, or neither', async () => {
    const orgId = randomUUID()
    const { userId } = await fillAccounts(test, orgId)
    const attemptIt = test.accounts.withOrg(orgId, async (tx) => {
      await tx.delete(member)
      await writeAudit(tx, {
        topic: 'access',
        actor: { type: 'user', id: userId, label: 'Prueba' },
        action: 'member.removed',
        text: 'ha quitado el acceso a Prueba',
        details: [],
        subject: { type: 'user', id: userId, label: 'Prueba' },
      })
      throw new Error('a medias')
    })
    await expect(attemptIt).rejects.toThrow('a medias')
    const members = await admin.query('SELECT 1 FROM auth.member WHERE organization_id = $1', [
      orgId,
    ])
    const audit = await admin.query(
      "SELECT 1 FROM audit_log WHERE org_id = $1 AND action LIKE 'member%'",
      [orgId],
    )
    expect([members.rowCount, audit.rowCount]).toEqual([1, 0])
  })
})
