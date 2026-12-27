import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { ensureOrganization } from '../../src/db/index.ts'
import { startFlow, wakeFlow } from '../../src/flows/index.ts'
import { type Claim, claimFlow, NotOurs } from '../../src/worker/claim.ts'
import { note, notesOf } from './errand.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

const orgId = randomUUID()
const FLOW = { name: 'test.claimed' }
let test: TestDatabase
let admin: pg.Client
beforeAll(async () => {
  test = await createTestDatabase()
  await ensureOrganization(test.config, { id: orgId, name: 'Prueba', slug: orgId })
  admin = await test.connect('admin')
})
afterAll(() => test?.destroy())

const take = (id: string) =>
  claimFlow(test.database, { orgId, ...FLOW, id }, new AbortController().signal)
/** Starts a flow and takes it up, or takes it up from whoever had it. */
async function mustTake(id: string) {
  await test.database.withOrg(orgId, (tx) => startFlow(tx, FLOW, id))
  const claim = await take(id)
  if (!claim) throw new Error('Tendría que seguir abierto')
  return claim
}
const wake = (id: string) => test.database.withOrg(orgId, (tx) => wakeFlow(tx, FLOW, id))
const notes = () => notesOf(test.database, orgId)
/** All that is written about a flow. */
const writtenOf = async (id: string) => ({
  ...(await admin.query('SELECT state, run, wake, heard FROM flow WHERE id = $1', [id])).rows[0],
  steps: (await admin.query('SELECT * FROM flow_step WHERE flow_id = $1', [id])).rows,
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
      for (const id of ids) await startFlow(tx, FLOW, id, { queue })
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
    const complaints = vi.spyOn(console, 'error')
    await queueUp('Bea', ['gets there', 'is late'])
    await admin.query("BEGIN; UPDATE flow SET state = 'running' WHERE id = 'gets there'")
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
