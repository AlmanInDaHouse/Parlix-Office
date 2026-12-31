import { setTimeout as wait } from 'node:timers/promises'
import type pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flowsDatabase, type OrgTx } from '../../src/db/index.ts'
import { type Flow, wakeFlow } from '../../src/flows/index.ts'
import { openBench, THE_LISTENER, THE_TURN } from './bench.ts'
import { note, notesOf } from './errand.ts'
import { idOf } from './flow-ids.ts'
import type { TestDatabase } from './harness.ts'
import { freePort } from './processes.ts'
import { asked, asks, doorOf, saves, timesAsked, waits } from './some-flows.ts'

/** Two queries, and in between the test does what it wants. */
const noteTwice = (id: string) => async (tx: OrgTx) => {
  await note(tx, id)
  asked.push(id)
  await doorOf(id).promise
  await note(tx, id)
}
const savesTwice: Flow = {
  name: 'test.saves_twice',
  run: async (flow, id) => {
    await flow.withOrg('save', noteTwice(id))
  },
}
/** The same in a step outside, with a connection that is not that of the step. */
const savesOutside: Flow = {
  name: 'test.saves_outside',
  run: async (flow, id) => {
    await flow.step('ask and save', () => test.database.withOrg(flow.orgId, noteTwice(id)))
  },
}
/** Asks somebody who is not there, from where only the database should be. */
let nobodyThere = ''
const asksInside: Flow = {
  name: 'test.asks_inside',
  run: async (flow, id) => {
    await flow.withOrg('ask and save', async (tx) => {
      asked.push(id)
      await note(tx, await (await fetch(nobodyThere)).text())
    })
  },
}
/** After its only step there is nothing left but to close it. */
const asksAndEnds: Flow = {
  name: 'test.asks_and_ends',
  run: async (flow, id) => {
    await flow.step('outside', () => {
      asked.push(id)
      return doorOf(id).promise
    })
  },
}

const bench = openBench([saves, savesTwice, savesOutside, waits, asks, asksInside, asksAndEnds])
const { ours, theirs, count, notes, start, wake, stateOf, timesOnceOver, inDbos } = bench
let test: TestDatabase
let admin: pg.Client
let dbos: pg.Client
const complaints = vi.spyOn(console, 'error').mockImplementation(() => {})
const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {})
const said = () => [...complaints.mock.calls, ...warnings.mock.calls].flat().join('\n')
const isSaid = (what: string) => expect.poll(said).toContain(what)

/** With nobody looking everywhere, except when it starts: what goes on again does so by itself. */
const work = (options = {}) =>
  bench.work({ lookEveryMs: 600_000, checkEveryMs: 600_000, graceMs: 100, ...options })

beforeAll(async () => {
  ;({ test, admin, dbos } = await bench.open())
  nobodyThere = `http://127.0.0.1:${await freePort()}`
  await work()
})
beforeEach(() => {
  complaints.mockClear()
  warnings.mockClear()
})
afterAll(() => bench.close())

/** Makes a table refuse something, as nobody has seen before. It gives how to put it right. */
async function refuse(client: pg.Client, what: string) {
  await client.query(`
    CREATE FUNCTION public.refuse() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'algo que nadie ha visto nunca'; END $$;
    CREATE TRIGGER refuse ${what} EXECUTE FUNCTION public.refuse()`)
  return () => client.query('DROP FUNCTION public.refuse() CASCADE')
}

describe('a flow does not break because', () => {
  it.each([
    ['a step', savesTwice],
    ['a step outside, which is done again', savesOutside],
  ])('its connection was cut between two queries of %s', async (id, flow) => {
    await start(flow, id)
    await expect.poll(() => timesAsked(id)).toBe(1)
    expect(await bench.cut("state = 'idle in transaction' AND query LIKE '%audit_log%'")).toBe(1)
    // By the time of the second query this side already knows, and then what fails has no code at all.
    await wait(100)
    doorOf(id).resolve('')
    expect(await timesOnceOver(flow, id)).toBe(2)
    expect(timesAsked(id)).toBe(2)
  })

  it('its connection was cut while it was being closed', async () => {
    await start(asksAndEnds, 'closing')
    await expect.poll(() => timesAsked('closing')).toBe(1)
    await admin.query(`BEGIN; SELECT FROM flow WHERE id = '${idOf('closing')}' FOR NO KEY UPDATE`)
    doorOf('closing').resolve('it')
    await expect.poll(bench.blocked).toBe(1)
    expect(await bench.cut("wait_event_type = 'Lock'")).toBe(1)
    await admin.query('COMMIT')
    await expect.poll(() => stateOf(asksAndEnds, 'closing')).toBe('finished')
    // That a connection is cut is nothing to complain about.
    expect(complaints).not.toHaveBeenCalled()
  })

  it('somebody else has taken it up, and it asks nobody for anything any more', async () => {
    // Of this worker: other tests have theirs at the same time.
    const query = `SELECT query_start FROM pg_stat_activity
      WHERE ${THE_TURN} AND datname = $1 AND pid <> pg_backend_pid()`
    const lastTimeItAskedForItsTurn = async () =>
      (await admin.query(query, [flowsDatabase(test.config)])).rows
    const before = await lastTimeItAskedForItsTurn()
    expect(before).toHaveLength(1)
    await dbos.query('BEGIN; LOCK TABLE dbos.operation_outputs IN ACCESS EXCLUSIVE MODE')
    await start(asks, 'elsewhere')
    await expect.poll(() => stateOf(asks, 'elsewhere')).toBe('running')
    await admin.query('UPDATE flow SET run = gen_random_uuid() WHERE id = $1', [idOf('elsewhere')])
    await dbos.query('COMMIT')
    // It may be that it is not the worker any more, so that is what it looks at.
    await expect.poll(lastTimeItAskedForItsTurn).not.toEqual(before)
    expect(timesAsked('elsewhere')).toBe(0)
    doorOf('elsewhere').resolve('it')
    await wake(asks, 'elsewhere')
    expect(await timesOnceOver(asks, 'elsewhere', 'elsewhere was woken')).toBe(1)
    expect(timesAsked('elsewhere')).toBe(1)
  })

  it('DBOS says that somebody else has taken it up', async () => {
    await start(asks, 'taken')
    await expect.poll(() => timesAsked('taken')).toBe(1)
    await inDbos('taken', "owner_xid = 'another', executor_id = 'another worker'")
    doorOf('taken').resolve('it')
    const saved = `SELECT FROM flow_step WHERE flow_id = '${idOf('taken')}' AND result IS NOT NULL`
    await expect.poll(() => count(admin, saved)).toBe(1)
    await wait(200)
    expect(await stateOf(asks, 'taken')).toBe('running')
    // It is left to them, and nobody complains.
    const theirs = "SELECT FROM dbos.workflow_status WHERE executor_id = 'another worker'"
    expect(await count(dbos, theirs)).toBe(1)
    expect(complaints).not.toHaveBeenCalled()
    // It goes on as soon as somebody looks at it.
    await wake(asks, 'taken')
    expect(await timesOnceOver(asks, 'taken', 'taken was woken')).toBe(1)
    expect(await timesOnceOver(asks, 'taken', 'taken got it')).toBe(1)
    expect(timesAsked('taken')).toBe(1)
  })

  it('DBOS fails in a way that nobody has seen before, while it works or while it sleeps', async () => {
    await start(waits, 'asleep')
    await expect.poll(notes).toContain('asleep waits')
    const mend = await refuse(dbos, 'BEFORE INSERT ON dbos.operation_outputs FOR EACH ROW')
    try {
      doorOf('working').resolve('it')
      await start(asks, 'working')
      await isSaid(`test.asks (${idOf('working')})`)
      await wake(waits, 'asleep')
      await isSaid(`test.waits (${idOf('asleep')})`)
      // It is tried again each time later, and not as fast as this computer can.
      await wait(500)
      expect(said().split(`test.asks (${idOf('working')})`).length - 1).toBeLessThan(4)
      expect(await stateOf(asks, 'working')).toBe('running')
      expect(await stateOf(waits, 'asleep')).toBe('running')
    } finally {
      await mend()
    }
    await wake(asks, 'working')
    expect(await timesOnceOver(asks, 'working', 'working was woken')).toBe(1)
    expect(await timesOnceOver(waits, 'asleep', 'asleep was woken')).toBe(1)
    expect(await timesOnceOver(waits, 'asleep', 'asleep waits')).toBe(1)
    expect(timesAsked('working')).toBe(1)
  })

  it('our database refuses something that is not its step', async () => {
    await admin.query('REVOKE INSERT ON flow_step FROM parlix_app')
    try {
      await start(saves, 'refused')
      await isSaid('42501')
      expect(said()).toContain(`el flujo test.saves (${idOf('refused')})`)
      expect(await stateOf(saves, 'refused')).toBe('running')
    } finally {
      await admin.query('GRANT INSERT ON flow_step TO parlix_app')
    }
    expect(await timesOnceOver(saves, 'refused')).toBe(1)
  })

  it('what it was told outside could not be saved, and nobody is asked again', async () => {
    const mend = await refuse(admin, 'BEFORE UPDATE ON flow_step FOR EACH ROW')
    try {
      doorOf('told').resolve('it')
      await start(asks, 'told')
      await isSaid('P0001')
      expect(await stateOf(asks, 'told')).toBe('running')
    } finally {
      await mend()
    }
    await wake(asks, 'told')
    expect(await timesOnceOver(asks, 'told', 'told got it')).toBe(1)
    expect(timesAsked('told')).toBe(1)
  })

  it('it could not be closed', async () => {
    const isClosing = `NEW.state = 'finished' AND NEW.id = '${idOf('stubborn')}'`
    const mend = await refuse(admin, `BEFORE UPDATE ON flow FOR EACH ROW WHEN (${isClosing})`)
    try {
      await start(saves, 'stubborn')
      await isSaid('P0001')
      expect(await stateOf(saves, 'stubborn')).toBe('running')
    } finally {
      await mend()
    }
    expect(await timesOnceOver(saves, 'stubborn')).toBe(1)
  })
})

it('a step fails if somebody who is not Postgres does not answer, also one of the database', async () => {
  await start(asksInside, 'alone')
  await expect.poll(() => stateOf(asksInside, 'alone')).toBe('broken')
  expect(timesAsked('alone')).toBe(1)
  expect(said()).toContain('ECONNREFUSED')
})

describe('what somebody asks for is not lost because', () => {
  it('the worker was not listening for a moment', async () => {
    expect(await bench.cut(THE_LISTENER)).toBe(1)
    await start(saves, 'unheard')
    expect(await timesOnceOver(saves, 'unheard')).toBe(1)
  })

  it('DBOS could not be told at the first attempt', async () => {
    const mend = await refuse(dbos, 'BEFORE INSERT ON dbos.workflow_status FOR EACH ROW')
    await start(saves, 'at the second one')
    await expect.poll(() => complaints.mock.calls.length).toBeGreaterThan(0)
    await mend()
    expect(await timesOnceOver(saves, 'at the second one')).toBe(1)
  })

  it('DBOS could not go on at the first attempt with what the one before left half way', async () => {
    await start(asks, 'left half way')
    await expect.poll(() => timesAsked('left half way')).toBe(1)
    await bench.rest()
    const mend = await refuse(dbos, 'BEFORE UPDATE ON dbos.workflow_status FOR EACH ROW')
    await work()
    await expect.poll(() => complaints.mock.calls.length).toBeGreaterThan(0)
    await mend()
    await expect.poll(() => timesAsked('left half way')).toBe(2)
    doorOf('left half way').resolve('it')
    await wake(asks, 'left half way')
    expect(await timesOnceOver(asks, 'left half way', 'left half way got it')).toBe(1)
  })

  it('DBOS lost its database, and the worker died before telling it again', async () => {
    await start(asks, 'told twice')
    await expect.poll(() => timesAsked('told twice')).toBe(1)
    await wake(asks, 'told twice')
    const told = `SELECT FROM dbos.notifications WHERE destination_uuid LIKE '%/${idOf('told twice')}'`
    await expect.poll(() => count(dbos, told)).toBe(1)
    await wait(100)
    await bench.rest()
    await dbos.query('TRUNCATE dbos.workflow_status, dbos.operation_outputs CASCADE')
    const mend = await refuse(dbos, 'BEFORE INSERT ON dbos.notifications FOR EACH ROW')
    await work()
    await expect.poll(() => timesAsked('told twice')).toBe(2)
    await expect.poll(() => complaints.mock.calls.length).toBeGreaterThan(0)
    await bench.rest()
    await mend()
    doorOf('told twice').resolve('it')
    await work()
    expect(await timesOnceOver(asks, 'told twice', 'told twice was woken')).toBe(1)
  })
})

it('a company does not wait for whoever takes their time with a flow of another one', async () => {
  await start(waits, 'held')
  await expect.poll(notes).toContain('held waits')
  // Somebody calls and the worker does not know yet, and by the time it does, somebody else is calling.
  await admin.query('ALTER TABLE flow DISABLE TRIGGER announce')
  await wake(waits, 'held')
  await admin.query('ALTER TABLE flow ENABLE TRIGGER announce')
  const [isHeld, release] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const slow = test.database.withOrg(ours, async (tx) => {
    await wakeFlow(tx, waits, idOf('held'))
    isHeld.resolve()
    await release.promise
  })
  try {
    await isHeld.promise
    await admin.query("SELECT pg_notify('work', $1)", [JSON.stringify({ orgId: ours })])
    await start(saves, 'of the others', theirs)
    const theirNotes = () => notesOf(test.database, theirs)
    await expect.poll(theirNotes, { timeout: 4000, interval: 25 }).toContain('of the others')
  } finally {
    release.resolve()
    await slow
  }
  expect(await timesOnceOver(waits, 'held', 'held was woken')).toBe(1)
})

describe('if our database comes back from an older copy than that of DBOS', () => {
  it('goes on from what ours says, and does again what is not there', async () => {
    doorOf('restored').resolve('it')
    await start(asks, 'restored')
    const inDbos = `SELECT FROM dbos.operation_outputs WHERE workflow_uuid LIKE '%/${idOf('restored')}'`
    await expect.poll(() => count(dbos, inDbos)).toBe(3)
    await bench.rest()
    // As if the copy had been made after its first step.
    await admin.query(`
      ALTER TABLE audit_log DISABLE TRIGGER append_only;
      DELETE FROM audit_log WHERE subject->>'label' = 'restored got it';
      ALTER TABLE audit_log ENABLE TRIGGER append_only;
      DELETE FROM flow_step WHERE flow_id = '${idOf('restored')}' AND number > 1`)
    await work()
    await wake(asks, 'restored')
    expect(await timesOnceOver(asks, 'restored', 'restored was woken')).toBe(1)
    expect(await timesOnceOver(asks, 'restored', 'restored got it')).toBe(1)
    expect(timesAsked('restored')).toBe(1)
  })

  it('forgets the flows that ours does not know, and those of a company that is not there', async () => {
    await start(waits, 'from the future')
    await expect.poll(notes).toContain('from the future waits')
    await bench.rest()
    await admin.query('DELETE FROM flow_step WHERE flow_id = $1', [idOf('from the future')])
    await admin.query('DELETE FROM flow WHERE id = $1', [idOf('from the future')])
    await work({ listCompanies: async () => [] })
    const inDbos = `SELECT FROM dbos.workflow_status WHERE workflow_uuid LIKE '%/${idOf('from the future')}'`
    await expect.poll(() => count(dbos, inDbos)).toBe(0)
  })
})

it('a flow that sleeps wakes up at the same time, however many times the worker starts', async () => {
  const deadline = async () => {
    const { rows } = await dbos.query<{ output: string }>(`
      SELECT output FROM dbos.operation_outputs
      WHERE workflow_uuid LIKE '%/${idOf('punctual')}' AND function_name = 'DBOS.sleep'`)
    return rows.map(({ output }) => output)
  }
  await start(waits, 'punctual')
  await expect.poll(deadline).toHaveLength(1)
  const before = await deadline()
  await bench.rest()
  await work()
  await start(saves, 'after waking up')
  await timesOnceOver(saves, 'after waking up')
  expect(await deadline()).toEqual(before)
  await wake(waits, 'punctual')
  expect(await timesOnceOver(waits, 'punctual', 'punctual was woken')).toBe(1)
})
