import { randomUUID } from 'node:crypto'
import { DBOS } from '@dbos-inc/dbos-sdk'
import { sql } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { ensureOrganization, type OrgTx, takeTurn } from '../../src/db/index.ts'
import { type Flow, startFlow, wakeFlow } from '../../src/flows/index.ts'
import { startWorker, type Worker, type WorkerOptions } from '../../src/worker/index.ts'
import { note, notesOf } from './errand.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

const [ours, theirs] = [randomUUID(), randomUUID()]
const SECRET = 'lo-que-solo-sabe-la-empresa'
const PATIENCE = { timeout: 10_000, interval: 25 }

let test: TestDatabase
let admin: pg.Client
let dbos: pg.Client
let dbosPid: number
let worker: Worker | null = null
const complaints = vi.spyOn(console, 'error').mockImplementation(() => {})

const saves: Flow = {
  name: 'test.saves',
  run: async (flow, id) => {
    await flow.withOrg('save', (tx) => note(tx, id))
  },
}
/** It does not finish saving until the test lets go of the lock with its name. */
const noteSlowly = async (tx: OrgTx, id: string, label: string) => {
  await note(tx, label)
  await tx.execute(sql`SELECT pg_advisory_xact_lock_shared(hashtext(${id}))`)
}
const savesSlowly: Flow = {
  name: 'test.saves_slowly.v2',
  run: async (flow, id) => {
    await flow.withOrg('save', (tx) => noteSlowly(tx, id, id))
  },
}
const waits: Flow = {
  name: 'test.waits',
  async run(flow, id) {
    await flow.withOrg('start', (tx) => note(tx, `${id} waits`))
    const woken = await flow.waitForWake(id === 'nobody comes' ? 0.2 : 3600)
    await flow.withOrg('end', (tx) => note(tx, `${id} ${woken ? 'was woken' : 'got tired'}`))
  },
}
/** Asks outside, where they take as long as the test wants. */
const doors = new Map<string, PromiseWithResolvers<string>>()
const doorOf = (id: string) => {
  const door = doors.get(id) ?? Promise.withResolvers<string>()
  doors.set(id, door)
  return door
}
const asked: string[] = []
const timesAsked = (id: string) => asked.filter((other) => other === id).length
const asks: Flow = {
  name: 'test.asks',
  async run(flow, id) {
    const answer = await flow.step('outside', (signal) => {
      asked.push(id)
      const left = Promise.withResolvers<never>()
      signal.addEventListener('abort', () => {
        asked.push(`${id}, left there`)
        left.reject(signal.reason)
      })
      return Promise.race([doorOf(id).promise, left.promise])
    })
    await flow.withOrg('saved', (tx) => noteSlowly(tx, id, `${id} got ${answer}`))
    await flow.waitForWake(3600)
    await flow.withOrg('end', (tx) => note(tx, `${id} was woken`))
  },
}
const breaks: Flow = {
  name: 'test.breaks',
  run: async (flow, id) => {
    await flow.withOrg('fail', async (tx) => {
      await note(tx, id)
      await tx.execute(sql`SELECT ${SECRET}::int`)
    })
  },
}
/** What it is told to do fails, it says so, and goes on. */
const stumbles: Flow = {
  name: 'test.stumbles',
  async run(flow, id) {
    const fail = flow.step('fail', async () => {
      asked.push(id)
      throw new Error(SECRET)
    })
    const problem = await fail.catch((error: Error) => error.message)
    await flow.withOrg('say so', (tx) => note(tx, `${id}: ${problem}`))
    await flow.waitForWake(3600)
    await flow.withOrg('end', (tx) => note(tx, `${id}, again: ${problem}`))
  },
}
/** Asks for another one and waits for it. */
const mother: Flow = {
  name: 'test.mother',
  async run(flow, id) {
    await flow.withOrg('ask', (tx) => startFlow(tx, daughter, id))
    await flow.waitForWake(3600)
    await flow.withOrg('end', (tx) => note(tx, `${id}: mother`))
  },
}
const daughter: Flow = {
  name: 'test.daughter',
  async run(flow, id) {
    await flow.withOrg('work', async (tx) => {
      await note(tx, `${id}: daughter`)
      await wakeFlow(tx, mother, id)
    })
  },
}
const reads: Flow = {
  name: 'test.reads',
  run: async (flow, id) => {
    const seen = await flow.withOrg('look', async (tx) => {
      const own = await tx.execute(sql`SELECT FROM flow WHERE id = ${id}`)
      const others = await tx.execute(sql`SELECT FROM audit_log WHERE org_id <> ${flow.orgId}`)
      return { own: own.rowCount, others: others.rowCount, secret: SECRET }
    })
    await flow.withOrg('tell', (tx) => note(tx, `${id} sees ${seen.own} and ${seen.others}`))
  },
}
/** What its steps give, each time that it runs from the beginning. */
const given: unknown[][] = []
const gives: Flow = {
  name: 'test.gives',
  async run(flow) {
    given.push([
      await flow.withOrg('a text', async () => '12'),
      await flow.withOrg('another', async () => '{"looks like": "JSON"}'),
      await flow.step('an object', async () => ({ on: new Date(0), a: '\0', none: undefined })),
      await flow.step('nothing', async () => {}),
      await flow.withOrg('null', async () => null),
    ])
    await flow.waitForWake(3600)
  },
}
/** Looks each time that it is woken, until it has the three answers. */
const looks: Flow = {
  name: 'test.looks',
  async run(flow, id) {
    const answers = () =>
      flow.withOrg('look', async (tx) => {
        const query = sql`SELECT FROM audit_log WHERE subject ->> 'label' LIKE ${`answer % for ${id}`}`
        return (await tx.execute(query)).rowCount ?? 0
      })
    while ((await answers()) < 3) await flow.waitForWake(3600)
    await flow.withOrg('end', (tx) => note(tx, `${id} has them all`))
  },
}
/** Somebody changes its code while it is half way. */
let stepName = 'as it was'
const changes: Flow = {
  name: 'test.changes',
  async run(flow, id) {
    await flow.withOrg(stepName, (tx) => note(tx, `${id} ${stepName}`))
    await flow.waitForWake(3600)
    await flow.withOrg('end', (tx) => note(tx, `${id} went on`))
  },
}
const flows = [
  ...[saves, savesSlowly, waits, asks, breaks, stumbles],
  ...[mother, daughter, reads, gives, looks, changes],
]

const work = async (options: Partial<WorkerOptions> = {}) => {
  worker = await startWorker({
    config: test.config,
    database: test.database,
    listCompanies: async () => [ours, theirs],
    flows,
    askEveryMs: 50,
    ...options,
  })
}
const rest = async () => {
  await worker?.close()
  worker = null
}

beforeAll(async () => {
  test = await createTestDatabase({ flows: true })
  for (const id of [ours, theirs]) {
    await ensureOrganization(test.config, { id, name: id, slug: id })
  }
  admin = await test.connect('admin')
  dbos = await test.connect('dbos')
  dbosPid = (await dbos.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
  await work()
})
afterEach(() => complaints.mockClear())
afterAll(async () => {
  await rest()
  await test?.destroy()
})

const start = (flow: Flow, id: string, orgId = ours) =>
  test.database.withOrg(orgId, (tx) => startFlow(tx, flow, id))
const wake = (flow: Flow, id: string, orgId = ours) =>
  test.database.withOrg(orgId, (tx) => wakeFlow(tx, flow, id))
const notes = () => notesOf(test.database, ours)
const count = async (client: pg.Client, query: string, values: unknown[] = []) =>
  (await client.query(query, values)).rowCount ?? 0
const stateOf = async (flow: Flow, id: string) => {
  const query = 'SELECT state FROM flow WHERE name = $1 AND id = $2'
  return (await admin.query(query, [flow.name, id])).rows[0]?.state
}
/** How many times it has left a mark, once it is over. */
const timesOnceOver = async (flow: Flow, id: string, label = id) => {
  await expect.poll(() => stateOf(flow, id), PATIENCE).toBe('finished')
  return (await notes()).filter((other) => other === label).length
}
/** Changes what DBOS thinks of a flow. */
const inDbos = (id: string, change: string) =>
  dbos.query(`UPDATE dbos.workflow_status SET ${change} WHERE workflow_uuid LIKE '%/${id}'`)
/** Cuts connections, as when Postgres restarts. */
const cut = (which: string) =>
  count(
    admin,
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
     WHERE starts_with(datname, $1) AND pid NOT IN (pg_backend_pid(), $2) AND ${which}`,
    [test.config.name, dbosPid],
  )
const THE_TURN = "query LIKE '%parlix-office:worker%'"
const blocked = () =>
  count(admin, "SELECT FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = $1", [
    test.config.name,
  ])

describe('startFlow', () => {
  it('starts it if the change that causes it is saved, and not at all if it is undone', async () => {
    const halfWay = test.database.withOrg(ours, async (tx) => {
      await startFlow(tx, saves, 'undone')
      throw new Error('la acción falla')
    })
    await expect(halfWay).rejects.toThrow('la acción falla')
    expect(await start(saves, 'saved')).toBe(true)
    expect(await timesOnceOver(saves, 'saved')).toBe(1)
    expect(await notes()).not.toContain('undone')
  })

  it('starts it once, although it is asked for many times, at once and after it is over', async () => {
    const asks = await Promise.all(Array.from({ length: 6 }, () => start(saves, 'once')))
    expect(asks.filter(Boolean)).toHaveLength(1)
    expect(await timesOnceOver(saves, 'once')).toBe(1)
    expect(await start(saves, 'once')).toBe(false)
    await start(saves, 'after once')
    await timesOnceOver(saves, 'after once')
    expect(await timesOnceOver(saves, 'once')).toBe(1)
  })

  it('keeps the flows of each company apart, also with the same id', async () => {
    await start(reads, 'the same')
    await start(reads, 'the same', theirs)
    for (const orgId of [ours, theirs]) {
      const own = () => notesOf(test.database, orgId)
      await expect.poll(own, PATIENCE).toContain('the same sees 1 and 0')
    }
    await start(waits, 'only ours')
    expect(await wake(waits, 'only ours', theirs)).toBe(false)
  })
})

describe('a flow that waits', () => {
  it('goes on when somebody wakes it, and also when nobody does and its time is over', async () => {
    await start(waits, 'somebody comes')
    await start(waits, 'nobody comes')
    await expect.poll(notes, PATIENCE).toContain('somebody comes waits')
    expect(await wake(waits, 'somebody comes')).toBe(true)
    expect(await timesOnceOver(waits, 'somebody comes', 'somebody comes was woken')).toBe(1)
    expect(await timesOnceOver(waits, 'nobody comes', 'nobody comes got tired')).toBe(1)
    expect(await wake(waits, 'nobody comes')).toBe(false)
  })

  it('hears whoever called while it was busy with something else', async () => {
    await start(asks, 'calls')
    await expect.poll(() => timesAsked('calls'), PATIENCE).toBe(1)
    await wake(asks, 'calls')
    doorOf('calls').resolve('it')
    expect(await timesOnceOver(asks, 'calls', 'calls was woken')).toBe(1)
  })

  it('can start another one and be woken by it', async () => {
    await start(mother, 'family')
    expect(await timesOnceOver(mother, 'family', 'family: mother')).toBe(1)
    expect(await timesOnceOver(daughter, 'family', 'family: daughter')).toBe(1)
  })
})

describe('a flow that breaks', () => {
  it('undoes the step, says so and does not stop the others', async () => {
    await start(breaks, 'broken')
    await start(saves, 'the next one')
    expect(await timesOnceOver(saves, 'the next one')).toBe(1)
    await expect.poll(() => stateOf(breaks, 'broken'), PATIENCE).toBe('broken')
    expect(await notes()).not.toContain('broken')
    expect(complaints.mock.calls.flat().join('\n')).toContain('test.breaks')
  })

  it('and one that nobody knows how to run stays there, and says so', async () => {
    const unknown = { ...saves, name: 'test.unknown' }
    await start(unknown, 'orphan')
    await start(saves, 'after the orphan')
    expect(await timesOnceOver(saves, 'after the orphan')).toBe(1)
    expect(await stateOf(unknown, 'orphan')).toBe('waiting')
    expect(complaints.mock.calls.flat().join('\n')).toContain('test.unknown')
    // It says so each time that it looks. The rest of these tests would hear it.
    await admin.query("UPDATE flow SET state = 'finished' WHERE id = 'orphan'")
  })
})

describe('the database of DBOS', () => {
  it('knows names and ids, and nothing of what the company has', async () => {
    await start(reads, 'private')
    await timesOnceOver(reads, 'private')
    const { rows: tables } = await dbos.query<{ name: string }>(
      "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'dbos'",
    )
    let everything = ''
    for (const { name } of tables) {
      const { rows } = await dbos.query(`SELECT to_jsonb(t)::text AS row FROM dbos."${name}" t`)
      everything += rows.map(({ row }) => row).join('\n')
    }
    for (const known of ['private', 'broken']) expect(everything).toContain(known)
    expect(everything).not.toContain(SECRET)
  })
})

describe('a worker that stops', () => {
  it('finishes the step it is in, and the next one goes on from there', async () => {
    await start(asks, 'in time')
    await start(stumbles, 'has stumbled')
    await start(gives, 'the same again')
    await expect.poll(() => timesAsked('in time'), PATIENCE).toBe(1)
    await expect.poll(notes, PATIENCE).toContain('has stumbled: Falla el paso «fail»')
    await expect.poll(() => given.length, PATIENCE).toBe(1)
    const resting = rest()
    doorOf('in time').resolve('it')
    await resting

    // Flows that wait for somebody see a lot of restarts. DBOS gives up after a hundred.
    await inDbos('has stumbled', 'recovery_attempts = 5000')
    // What is asked for in the meantime is not lost either.
    await start(saves, 'nobody there')
    const asleep = [
      [asks, 'in time'],
      [stumbles, 'has stumbled'],
      [gives, 'the same again'],
    ] as const
    for (const [flow, id] of asleep) expect(await wake(flow, id)).toBe(true)
    // Nor because Postgres does not answer when it is time to look.
    const listCompanies = vi.fn(async () => [ours, theirs])
    listCompanies.mockRejectedValueOnce(Object.assign(new Error('sin sitio'), { code: '53300' }))
    await work({ listCompanies })
    expect(await timesOnceOver(saves, 'nobody there')).toBe(1)
    expect(await timesOnceOver(asks, 'in time', 'in time got it')).toBe(1)
    const stumbled = 'has stumbled, again: Falla el paso «fail»'
    expect(await timesOnceOver(stumbles, 'has stumbled', stumbled)).toBe(1)
    for (const id of ['in time', 'has stumbled']) expect(timesAsked(id), id).toBe(1)
    // Whoever finished in time is not told to leave it there afterwards.
    expect(asked).not.toContain('in time, left there')

    // What the steps gave comes back to the letter, and the first time it was already like that.
    await timesOnceOver(gives, 'the same again')
    const all = [
      '12',
      '{"looks like": "JSON"}',
      { on: new Date(0).toJSON(), a: '\0' },
      undefined,
      null,
    ]
    expect(given).toStrictEqual([all, all])
  })

  it('cuts the step if it takes too long, and the next one does it again', async () => {
    await rest()
    await work({ graceMs: 100 })
    await start(asks, 'too long')
    await expect.poll(() => timesAsked('too long'), PATIENCE).toBe(1)
    await rest()
    expect(asked).toContain('too long, left there')
    expect(complaints.mock.calls.flat().join('\n')).not.toContain('too long')
    expect(await stateOf(asks, 'too long')).toBe('running')
    doorOf('too long').resolve('it at last')
    await wake(asks, 'too long')
    await work()
    expect(await timesOnceOver(asks, 'too long', 'too long got it at last')).toBe(1)
    expect(timesAsked('too long')).toBe(2)
  })

  it('does not wait for the flows that sleep', async () => {
    await rest()
    await work({ graceMs: 60_000 })
    await start(waits, 'sleeper')
    await expect.poll(notes, PATIENCE).toContain('sleeper waits')
    const before = Date.now()
    complaints.mockClear()
    await rest()
    expect(Date.now() - before).toBeLessThan(5000)
    expect(complaints).not.toHaveBeenCalled()
    await wake(waits, 'sleeper')
    await work()
    expect(await timesOnceOver(waits, 'sleeper', 'sleeper was woken')).toBe(1)
    expect(await timesOnceOver(waits, 'sleeper', 'sleeper waits')).toBe(1)
  })
})

describe('a worker with other code', () => {
  it('leaves alone the flows that it does not know, and breaks the ones whose steps have changed', async () => {
    const changing = ['known to both', 'known to us']
    await start(waits, 'unknown to it')
    await expect.poll(notes, PATIENCE).toContain('unknown to it waits')
    for (const id of changing) {
      await start(changes, id)
      await expect.poll(notes, PATIENCE).toContain(`${id} as it was`)
    }
    await rest()
    await work({ flows: [saves] })
    const taken = `SELECT FROM dbos.workflow_status
      WHERE workflow_uuid LIKE '%/%known to%' AND status = 'PENDING' AND executor_id = $1`
    await expect.poll(() => count(dbos, taken, [DBOS.executorID]), PATIENCE).toBe(3)
    await start(saves, 'known to it')
    expect(await timesOnceOver(saves, 'known to it')).toBe(1)
    await rest()
    for (const id of changing) expect(await stateOf(changes, id), id).toBe('running')
    expect(await stateOf(waits, 'unknown to it')).toBe('running')
    await wake(waits, 'unknown to it')

    stepName = 'as it is now'
    await dbos.query("DELETE FROM dbos.operation_outputs WHERE workflow_uuid LIKE '%/known to us'")
    await work()
    expect(await timesOnceOver(waits, 'unknown to it', 'unknown to it was woken')).toBe(1)
    for (const id of changing) {
      await expect.poll(() => stateOf(changes, id), PATIENCE).toBe('broken')
      expect(await notes()).not.toContain(`${id} as it is now`)
    }
  })
})

describe('whatever happens to DBOS, our database is the truth', () => {
  it('does nothing again if DBOS did not get to know that a flow was over', async () => {
    await start(saves, 'over')
    await timesOnceOver(saves, 'over')
    await rest()
    const itsStatus = "FROM dbos.workflow_status WHERE workflow_uuid LIKE '%/over' AND status ="
    await inDbos('over', "status = 'PENDING'")
    expect(await count(dbos, `SELECT ${itsStatus} 'PENDING'`)).toBe(1)
    // Nor if by then nobody remembers its steps.
    await dbos.query("DELETE FROM dbos.operation_outputs WHERE workflow_uuid LIKE '%/over'")
    await admin.query("DELETE FROM flow_step WHERE flow_id = 'over'")
    await work()
    await expect.poll(() => count(dbos, `SELECT ${itsStatus} 'SUCCESS'`), PATIENCE).toBe(1)
    expect(await timesOnceOver(saves, 'over')).toBe(1)
  })

  it('goes on with one that DBOS believes to be over', async () => {
    await start(waits, 'not over yet')
    await expect.poll(notes, PATIENCE).toContain('not over yet waits')
    await rest()
    await inDbos('not over yet', "status = 'SUCCESS'")
    await wake(waits, 'not over yet')
    await work()
    expect(await timesOnceOver(waits, 'not over yet', 'not over yet was woken')).toBe(1)
    expect(await timesOnceOver(waits, 'not over yet', 'not over yet waits')).toBe(1)
  })

  it('goes on with everything from where it was if that of DBOS is lost', async () => {
    const answer = (number: number) =>
      test.database.withOrg(ours, async (tx) => {
        await note(tx, `answer ${number} for looking`)
        await wakeFlow(tx, looks, 'looking')
      })
    const times = () =>
      count(admin, "SELECT FROM flow_step WHERE flow_id = 'looking' AND name = 'look'")
    await rest()
    await work({ graceMs: 0 })
    await start(looks, 'looking')
    for (const number of [1, 2]) {
      await expect.poll(times, PATIENCE).toBe(number)
      await answer(number)
    }
    await expect.poll(times, PATIENCE).toBe(3)
    await start(stumbles, 'has fallen')
    await expect.poll(notes, PATIENCE).toContain('has fallen: Falla el paso «fail»')
    // This one has its answer and has been woken, but it has not got there yet: DBOS has been told, and
    // nobody else is going to tell it again.
    await admin.query("SELECT pg_advisory_lock(hashtext('survivor'))")
    doorOf('survivor').resolve('it')
    await start(asks, 'survivor')
    await expect.poll(blocked, PATIENCE).toBe(1)
    await wake(asks, 'survivor')
    const given = "SELECT FROM flow WHERE id = 'survivor' AND wakes_given = 1"
    await expect.poll(() => count(admin, given), PATIENCE).toBe(1)
    await rest()
    await dbos.query('TRUNCATE dbos.workflow_status, dbos.operation_outputs CASCADE')
    await admin.query("SELECT pg_advisory_unlock(hashtext('survivor'))")
    // It comes after two others that were heard: they are not to take it for theirs.
    await answer(3)
    await work()
    expect(await timesOnceOver(looks, 'looking', 'looking has them all')).toBe(1)
    // What failed, failed: it is not tried again.
    await wake(stumbles, 'has fallen')
    const fallen = 'has fallen, again: Falla el paso «fail»'
    expect(await timesOnceOver(stumbles, 'has fallen', fallen)).toBe(1)
    expect(timesAsked('has fallen')).toBe(1)
    expect(await timesOnceOver(asks, 'survivor', 'survivor was woken')).toBe(1)
    expect(await timesOnceOver(asks, 'survivor', 'survivor got it')).toBe(1)
    expect(timesAsked('survivor')).toBe(1)
  })
})

describe('one worker at a time', () => {
  it('does not start if two flows have the same name, and leaves the turn free', async () => {
    await rest()
    await expect(work({ flows: [saves, { ...waits, name: saves.name }] })).rejects.toThrow(
      'test.saves',
    )
    await work()
    await start(saves, 'after the mistake')
    expect(await timesOnceOver(saves, 'after the mistake')).toBe(1)
  })

  it('leaves nothing going on if it cannot start', async () => {
    await rest()
    await work({ graceMs: 0 })
    await start(asks, 'false start')
    await expect.poll(() => timesAsked('false start'), PATIENCE).toBe(1)
    await rest()
    // Somebody had taken it up again, and died before beginning: DBOS begins it on its own.
    await inDbos('false start', "status = 'ENQUEUED', queue_name = '_dbos_internal_queue'")
    const listen = async () => {
      await vi.waitFor(() => expect(timesAsked('false start')).toBe(2), PATIENCE)
      throw new Error('no se puede escuchar')
    }
    // Whoever were still going on when DBOS is no longer there would fail, and be left broken.
    const shutdown = DBOS.shutdown.bind(DBOS)
    vi.spyOn(DBOS, 'shutdown').mockImplementationOnce(async () => {
      await shutdown()
      doorOf('false start').resolve('it')
      await new Promise((resolve) => setTimeout(resolve, 100))
    })
    const failing = work({ database: { ...test.database, listen } })
    await expect(failing).rejects.toThrow('no se puede escuchar')
    await wake(asks, 'false start')
    await work()
    expect(await timesOnceOver(asks, 'false start', 'false start got it')).toBe(1)
  })

  it('waits while another one has the turn, and works as soon as it lets go', async () => {
    await rest()
    const turn = await takeTurn(test.config)
    if (!turn) throw new Error('El turno tendría que estar libre')
    await work()
    await start(saves, 'my turn')
    expect(await takeTurn(test.config)).toBeNull()
    expect(await stateOf(saves, 'my turn')).toBe('waiting')
    await turn.release()
    expect(await timesOnceOver(saves, 'my turn')).toBe(1)
  })

  it('starts again by itself if it loses it, and nothing is saved twice', async () => {
    await admin.query("SELECT pg_advisory_lock(hashtext('saving'))")
    await start(savesSlowly, 'saving')
    await start(asks, 'asking')
    await start(waits, 'sleeping')
    await expect.poll(blocked, PATIENCE).toBe(1)
    await expect.poll(() => timesAsked('asking'), PATIENCE).toBe(1)
    await expect.poll(notes, PATIENCE).toContain('sleeping waits')

    expect(await cut(THE_TURN)).toBe(1)
    // The one before is still saving its step when the next one gets there: it has to wait for it.
    await expect.poll(blocked, PATIENCE).toBe(2)
    await expect.poll(() => timesAsked('asking'), PATIENCE).toBe(2)
    await admin.query("SELECT pg_advisory_unlock(hashtext('saving'))")
    doorOf('asking').resolve('it')
    await wake(asks, 'asking')
    await wake(waits, 'sleeping')

    expect(await timesOnceOver(savesSlowly, 'saving')).toBe(1)
    expect(await timesOnceOver(asks, 'asking', 'asking got it')).toBe(1)
    expect(await timesOnceOver(waits, 'sleeping', 'sleeping was woken')).toBe(1)
  })

  it('goes on after a restart of Postgres, and does the step that was cut again', async () => {
    await admin.query("SELECT pg_advisory_lock(hashtext('restart'))")
    await start(savesSlowly, 'restart')
    await expect.poll(blocked, PATIENCE).toBe(1)
    expect(await cut("usename IN ('parlix_app', 'parlix_dbos')")).toBeGreaterThan(3)
    await admin.query("SELECT pg_advisory_unlock(hashtext('restart'))")
    expect(await timesOnceOver(savesSlowly, 'restart')).toBe(1)
    await start(saves, 'after the restart')
    expect(await timesOnceOver(saves, 'after the restart')).toBe(1)
  })
})

describe('once in a while', () => {
  beforeAll(async () => {
    await start(waits, 'taken')
    await vi.waitFor(async () => expect(await notes()).toContain('taken waits'), PATIENCE)
    await rest()
    await inDbos('taken', "status = 'CANCELLED'")
    await work({ lookEveryMs: 100 })
  })

  it('takes up what another worker took after losing its turn, and never did', async () => {
    await wake(waits, 'taken')
    await inDbos('taken', "status = 'PENDING', executor_id = 'another one'")
    expect(await timesOnceOver(waits, 'taken', 'taken was woken')).toBe(1)
    expect(await timesOnceOver(waits, 'taken', 'taken waits')).toBe(1)
  })

  it('looks at everything, in case a notice got lost', async () => {
    await admin.query('ALTER TABLE flow DISABLE TRIGGER announce')
    await start(saves, 'no notice')
    expect(await timesOnceOver(saves, 'no notice')).toBe(1)
    await admin.query('ALTER TABLE flow ENABLE TRIGGER announce')
  })

  it('forgets what each step gave, and when, in the flows that are over', async () => {
    await start(waits, 'not over')
    await expect.poll(notes, PATIENCE).toContain('not over waits')
    await start(reads, 'forgotten')
    await timesOnceOver(reads, 'forgotten')
    const left = async () => [
      await count(dbos, "SELECT FROM dbos.workflow_status WHERE status = 'SUCCESS'"),
      await count(
        dbos,
        "SELECT FROM dbos.operation_outputs WHERE workflow_uuid LIKE '%/forgotten'",
      ),
      await count(admin, "SELECT FROM flow_step WHERE flow_id = 'forgotten'"),
    ]
    await expect.poll(left, PATIENCE).toEqual([0, 0, 0])
    expect(await count(admin, "SELECT FROM flow_step WHERE flow_id = 'not over'")).toBe(1)
    // It is still known that it was done.
    expect(await start(reads, 'forgotten')).toBe(false)
  })
})
