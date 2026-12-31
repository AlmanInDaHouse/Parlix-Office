import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ensureOrganization, type OrgTx } from '../../src/db/index.ts'
import { startFlow, wakeFlow } from '../../src/flows/index.ts'
import { type Claim, claimFlow, NotOurs } from '../../src/worker/claim.ts'
import { note, notesOf } from './errand.ts'
import { idOf } from './flow-ids.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

const orgId = randomUUID()
const FLOW = { name: 'test.claimed' }
const complaints = vi.spyOn(console, 'error').mockImplementation(() => {})
let test: TestDatabase
let admin: pg.Client
beforeAll(async () => {
  test = await createTestDatabase()
  await ensureOrganization(test.config, { id: orgId, name: 'Prueba', slug: orgId })
  admin = await test.connect('admin')
})
beforeEach(() => complaints.mockClear())
afterAll(() => test?.destroy())

const take = (id: string) =>
  claimFlow(test.database, { orgId, ...FLOW, id: idOf(id) }, new AbortController().signal)
/** Starts a flow and takes it up, or takes it up from whoever had it. */
async function mustTake(id: string) {
  await test.database.withOrg(orgId, (tx) => startFlow(tx, FLOW, idOf(id)))
  const claim = await take(id)
  if (!claim) throw new Error('Tendría que seguir abierto')
  return claim
}
const wake = (id: string) => test.database.withOrg(orgId, (tx) => wakeFlow(tx, FLOW, idOf(id)))
const notes = () => notesOf(test.database, orgId)
/** All that is written about a flow. */
const writtenOf = async (id: string) => ({
  ...(await admin.query('SELECT state, run, wake, heard FROM flow WHERE id = $1', [idOf(id)]))
    .rows[0],
  steps: (await admin.query('SELECT * FROM flow_step WHERE flow_id = $1', [idOf(id)])).rows,
})
const blocked = async () => {
  const query = "SELECT FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = 'Lock'"
  return (await admin.query(query, [test.config.name])).rowCount
}

describe('whoever had a flow before somebody else took it up', () => {
  it.each<[string, (claim: Claim) => Promise<unknown>]>([
    ['gets to know when it asks', (claim) => claim.check()],
    ['saves nothing', (claim) => claim.save(2, 'two', (tx) => note(tx, 'too late'))],
    ['does not say that a step has failed', (claim) => claim.fail(2, 'two')],
    ['does not say that it has heard anybody', (claim) => claim.hear(2, 'waitForWake', true)],
  ])('%s', async (what, attempt) => {
    const before = await mustTake(what)
    await before.save(1, 'one', async () => 'it')
    await wake(what)
    await mustTake(what)
    const written = await writtenOf(what)
    await expect(attempt(before)).rejects.toThrow(NotOurs)
    expect(await writtenOf(what)).toEqual(written)
    expect(await notes()).not.toContain('too late')
  })

  it('does not close it', async () => {
    const before = await mustTake('not closed')
    await before.save(1, 'one', async () => 'it')
    await mustTake('not closed')
    const written = await writtenOf('not closed')
    await before.close('broken')
    expect(await writtenOf('not closed')).toEqual(written)
  })

  it('saves nothing either if it was still theirs when they began to', async () => {
    const before = await mustTake('just in time')
    await admin.query('BEGIN; LOCK TABLE flow_step IN SHARE ROW EXCLUSIVE MODE')
    const saving = before.save(1, 'one', (tx) => note(tx, 'just in time'))
    const failing = expect(saving).rejects.toThrow(NotOurs)
    await expect.poll(blocked).toBe(1)
    await mustTake('just in time')
    await admin.query('COMMIT')
    await failing
    expect(await notes()).not.toContain('just in time')
    expect((await writtenOf('just in time')).steps).toEqual([])
  })
})

it('a step that two are saving at once is done by the first one, and both get what it gave', async () => {
  const before = await mustTake('at once')
  const [isSaving, finish] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const saving = before.save(1, 'one', async (tx) => {
    await note(tx, 'at once')
    isSaving.resolve()
    await finish.promise
    return 'from the first one'
  })
  await isSaving.promise
  const next = (await mustTake('at once')).save(1, 'one', (tx) => note(tx, 'at once'))
  await expect.poll(blocked).toBe(1)
  finish.resolve()
  const gave = { name: 'one', failed: false, result: 'from the first one' }
  expect([await saving, await next]).toEqual([gave, gave])
  expect((await notes()).filter((label) => label === 'at once')).toHaveLength(1)
})

/** Where our database may fail while it saves a step, without what the step does having failed. */
const OURS = {
  'is written down': 'TRIGGER trap BEFORE INSERT ON flow_step FOR EACH ROW EXECUTE FUNCTION trap()',
  'has to be still ours':
    'POLICY trap ON flow AS RESTRICTIVE FOR SELECT TO parlix_app USING (goes_past())',
  'has given something':
    'TRIGGER trap BEFORE UPDATE ON flow_step FOR EACH ROW EXECUTE FUNCTION trap()',
  'is saved': `CONSTRAINT TRIGGER trap AFTER INSERT ON flow_step DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION trap()`,
}

/**
 * Does something while there is a trap there: once it is set, it fails as nobody has seen before, and only
 * once. What a sequence counts is not undone with the transaction, so whoever tries again gets past.
 */
async function withTrap(where: keyof typeof OURS, work: (set: () => Promise<unknown>) => unknown) {
  await admin.query(`
    CREATE SEQUENCE trap;
    CREATE FUNCTION goes_past() RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER AS $$
      BEGIN
        IF nextval('trap') = 1 THEN RAISE EXCEPTION 'algo que nadie ha visto nunca'; END IF;
        RETURN true;
      END $$;
    CREATE FUNCTION trap() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN PERFORM goes_past(); RETURN NEW; END $$;
    CREATE ${OURS[where]};
    SELECT setval('trap', 1)`)
  let times = 0
  try {
    await work(() => admin.query("SELECT setval('trap', 1, false)"))
    times = Number((await admin.query('SELECT last_value FROM trap')).rows[0].last_value)
  } finally {
    await admin.query('DROP FUNCTION goes_past(), trap() CASCADE; DROP SEQUENCE trap')
  }
  // Whoever fell into it, and whoever got past.
  expect(times).toBeGreaterThan(1)
}

describe('a failure of ours that nobody has seen before', () => {
  const places = Object.keys(OURS) as (keyof typeof OURS)[]

  it.each(places)('is not of the step when it %s', async (where) => {
    const claim = await mustTake(where)
    await withTrap(where, async (set) => {
      await set()
      const saving = claim.save(1, 'one', async (tx) => {
        await note(tx, where)
        return 'it'
      })
      expect(await saving).toEqual({ name: 'one', failed: false, result: 'it' })
    })
    expect((await notes()).filter((label) => label === where)).toHaveLength(1)
    expect(complaints).toHaveBeenCalledOnce()
  })

  it('is not of the step either if its connection was cut the time before', async () => {
    const claim = await mustTake('cut before')
    await withTrap('has to be still ours', async (set) => {
      const done = vi.fn(async (tx: OrgTx) => {
        if (done.mock.calls.length > 1) return note(tx, 'cut before')
        const { rows } = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`)
        await set()
        await admin.query('SELECT pg_terminate_backend($1)', [rows[0]?.pid])
        await tx.execute(sql`SELECT 'nobody is there'`)
      })
      expect(await claim.save(1, 'one', done)).toMatchObject({ failed: false })
      expect(done).toHaveBeenCalledTimes(2)
    })
    expect((await notes()).filter((label) => label === 'cut before')).toHaveLength(1)
  })

  it('does not say either that it is of somebody else', async () => {
    const claim = await mustTake('still ours')
    await withTrap('has to be still ours', async (set) => {
      await set()
      await claim.check()
    })
  })
})

it.each<[string, (tx: OrgTx) => Promise<unknown>]>([
  ['fails', () => Promise.reject(new Error('algo suyo'))],
  ['gives something that cannot be written down', async () => 7n],
  // Postgres takes nothing else in that transaction, and what it refuses is what comes next: ours.
  ['hides that something of it has failed', (tx) => tx.execute(sql`SELECT 1 / 0`).catch(() => 0)],
])('a step fails at the first attempt if what it does %s', async (what, change) => {
  const claim = await mustTake(what)
  const done = vi.fn(change)
  await expect(claim.save(1, 'one', done)).rejects.toThrow()
  expect(done).toHaveBeenCalledOnce()
  expect((await writtenOf(what)).steps).toEqual([])
})

it.each(['finished', 'broken'] as const)('nobody takes up one that is %s', async (state) => {
  const claim = await mustTake(state)
  await claim.save(1, 'one', async () => 'it')
  await claim.close(state)
  const written = await writtenOf(state)
  expect(written).toMatchObject({ state, steps: [] })
  expect(await take(state)).toBeNull()
  expect(await writtenOf(state)).toEqual(written)
})

describe('of a queue', () => {
  const queueUp = (queue: string, ids: string[]) =>
    test.database.withOrg(orgId, async (tx) => {
      for (const id of ids) await startFlow(tx, FLOW, idOf(id), { queue })
    })

  it('nobody takes up one until the one that has the turn is over', async () => {
    await queueUp('Ana', ['has the turn', 'waits for it'])
    const first = await mustTake('has the turn')
    expect(await take('waits for it')).toBeNull()
    expect(await writtenOf('waits for it')).toMatchObject({ state: 'waiting', run: null })
    // Whoever takes up the same one again has its turn as well.
    const again = await mustTake('has the turn')
    await first.close('finished')
    expect(await take('waits for it')).toBeNull()
    await again.close('finished')
    expect(await take('waits for it')).not.toBeNull()
  })

  it('only one is taken up if they are at once, and it is nothing to complain about', async () => {
    await queueUp('Bea', ['gets there', 'is late'])
    await admin.query(`BEGIN; UPDATE flow SET state = 'running' WHERE id = '${idOf('gets there')}'`)
    const taking = take('is late')
    await expect.poll(blocked).toBe(1)
    await admin.query('COMMIT')
    expect(await taking).toBeNull()
    expect(complaints).not.toHaveBeenCalled()
  })
})

it('whoever goes on because its time is over has heard nobody, and whoever is called has', async () => {
  const claim = await mustTake('calls')
  await wake('calls')
  await claim.hear(1, 'waitForWake', false)
  const { wake: called, heard } = await writtenOf('calls')
  expect([called, heard]).toEqual([expect.any(String), null])
  await claim.hear(2, 'waitForWake', true)
  expect(await writtenOf('calls')).toMatchObject({ wake: called, heard: called })
})
