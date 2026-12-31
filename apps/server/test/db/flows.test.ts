import { setTimeout as wait } from 'node:timers/promises'
import { sql } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { type Flow, startFlow, wakeFlow } from '../../src/flows/index.ts'
import { openBench } from './bench.ts'
import { note, notesOf } from './errand.ts'
import { idOf } from './flow-ids.ts'
import type { TestDatabase } from './harness.ts'
import { asked, asks, doorOf, saves, timesAsked, waits } from './some-flows.ts'

const SECRET = 'lo-que-solo-sabe-la-empresa'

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
    await flow.withOrg('ask', (tx) => startFlow(tx, daughter, idOf(id)))
    await flow.waitForWake(3600)
    await flow.withOrg('end', (tx) => note(tx, `${id}: mother`))
  },
}
const daughter: Flow = {
  name: 'test.daughter',
  async run(flow, id) {
    await flow.withOrg('work', async (tx) => {
      await note(tx, `${id}: daughter`)
      await wakeFlow(tx, mother, idOf(id))
    })
  },
}
/** Busy until the test says so, and then it waits twice. */
const listens: Flow = {
  name: 'test.listens',
  async run(flow, id) {
    await flow.step('outside', () => {
      asked.push(id)
      return doorOf(id).promise
    })
    const first = await flow.waitForWake(3600)
    const second = await flow.waitForWake(0.2)
    await flow.withOrg('end', (tx) => note(tx, `${id} hears: ${first}, ${second}`))
  },
}
const reads: Flow = {
  name: 'test.reads',
  run: async (flow, id) => {
    const seen = await flow.withOrg('look', async (tx) => {
      const own = await tx.execute(sql`SELECT FROM flow WHERE id = ${idOf(id)}`)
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

const bench = openBench([
  ...[saves, waits, asks, breaks, stumbles, mother],
  ...[daughter, listens, reads, gives, looks, changes],
])
const { ours, theirs, count, notes, start, wake, stateOf, timesOnceOver, inDbos, work, rest } =
  bench
let test: TestDatabase
let admin: pg.Client
let dbos: pg.Client
const complaints = vi.spyOn(console, 'error').mockImplementation(() => {})
const said = () => complaints.mock.calls.flat().join('\n')

beforeAll(async () => {
  ;({ test, admin, dbos } = await bench.open())
  await work()
})
afterEach(() => complaints.mockClear())
afterAll(() => bench.close())

/** What DBOS has written down of a flow. */
const ofDbos = (id: string, what = 'TRUE') =>
  count(
    dbos,
    `SELECT FROM dbos.workflow_status WHERE workflow_uuid LIKE '%/${idOf(id)}' AND ${what}`,
  )

describe('startFlow', () => {
  it('starts it if the change that causes it is saved, and not at all if it is undone', async () => {
    const halfWay = test.database.withOrg(ours, async (tx) => {
      await startFlow(tx, saves, idOf('undone'))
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

  it('takes the id of a row, and nothing that says something of anybody', async () => {
    for (const id of ['ana@prueba.example', 'oferta-7', '']) {
      const asking = test.database.withOrg(ours, (tx) => startFlow(tx, saves, id))
      await expect(asking, id).rejects.toMatchObject({ cause: { code: '22P02' } })
    }
  })

  it('keeps the flows of each company apart, also with the same id', async () => {
    await start(reads, 'the same')
    await start(reads, 'the same', theirs)
    for (const orgId of [ours, theirs]) {
      const own = () => notesOf(test.database, orgId)
      await expect.poll(own).toContain('the same sees 1 and 0')
    }
    await start(waits, 'only ours')
    expect(await wake(waits, 'only ours', theirs)).toBe(false)
  })
})

describe('a flow that waits', () => {
  it('goes on when somebody wakes it, and also when nobody does and its time is over', async () => {
    await start(waits, 'somebody comes')
    await start(waits, 'nobody comes')
    await expect.poll(notes).toContain('somebody comes waits')
    expect(await wake(waits, 'somebody comes')).toBe(true)
    expect(await timesOnceOver(waits, 'somebody comes', 'somebody comes was woken')).toBe(1)
    expect(await timesOnceOver(waits, 'nobody comes', 'nobody comes got tired')).toBe(1)
    expect(await wake(waits, 'nobody comes')).toBe(false)
  })

  it('hears once whoever called while it was busy, however many times that is looked at', async () => {
    await start(listens, 'busy')
    await expect.poll(() => timesAsked('busy')).toBe(1)
    await wake(listens, 'busy')
    for (const id of ['look', 'and look', 'and look again']) {
      await start(saves, id)
      await timesOnceOver(saves, id)
    }
    doorOf('busy').resolve('')
    expect(await timesOnceOver(listens, 'busy', 'busy hears: true, false')).toBe(1)
  })

  it('hears whoever called before it had even begun', async () => {
    await rest()
    await start(waits, 'too early')
    expect(await wake(waits, 'too early')).toBe(true)
    await work()
    expect(await timesOnceOver(waits, 'too early', 'too early was woken')).toBe(1)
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
    await expect.poll(() => stateOf(breaks, 'broken')).toBe('broken')
    expect(await notes()).not.toContain('broken')
    expect(said()).toContain('test.breaks')
  })

  it('and one that nobody knows how to run stays there, and it is said once', async () => {
    const unknown = { name: 'test.unknown' }
    await start(unknown, 'orphan')
    for (const id of ['after the orphan', 'and after that']) {
      await start(saves, id)
      expect(await timesOnceOver(saves, id)).toBe(1)
    }
    expect(await stateOf(unknown, 'orphan')).toBe('waiting')
    expect(said().split('test.unknown')).toHaveLength(2)
  })
})

describe('the database of DBOS', () => {
  it('knows names and ids, and nothing of what the company has', async () => {
    await start(reads, 'private')
    await start(breaks, 'privately broken')
    await timesOnceOver(reads, 'private')
    await expect.poll(() => stateOf(breaks, 'privately broken')).toBe('broken')
    const { rows: tables } = await dbos.query<{ name: string }>(
      "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'dbos'",
    )
    let everything = ''
    for (const { name } of tables) {
      const { rows } = await dbos.query(`SELECT to_jsonb(t)::text AS row FROM dbos."${name}" t`)
      everything += rows.map(({ row }) => row).join('\n')
    }
    for (const known of ['private', 'privately broken']) {
      expect(everything).toContain(idOf(known))
    }
    for (const own of [SECRET, 'sees', 'tell']) expect(everything).not.toContain(own)
  })
})

describe('a worker that stops', () => {
  it('finishes the step it is in, and the next one goes on from there', async () => {
    await start(asks, 'in time')
    await start(stumbles, 'has stumbled')
    await start(gives, 'the same again')
    await expect.poll(() => timesAsked('in time')).toBe(1)
    await expect.poll(notes).toContain('has stumbled: Falla el paso «fail»')
    await expect.poll(() => given.length).toBe(1)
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
    // Nor because something fails when it is time to look.
    const listCompanies = vi.fn(async () => [ours, theirs])
    listCompanies.mockRejectedValueOnce(new Error('algo falla'))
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

  it('begins no other step, although it still has time because of another flow', async () => {
    const ids = ['the last one', 'one more']
    for (const id of ids) await start(asks, id)
    for (const id of ids) await expect.poll(() => timesAsked(id)).toBe(1)
    const resting = rest()
    doorOf('one more').resolve('it')
    const saved = `SELECT FROM flow_step WHERE flow_id = '${idOf('one more')}' AND result IS NOT NULL`
    await expect.poll(() => count(admin, saved)).toBe(1)
    await wait(100)
    doorOf('the last one').resolve('it')
    await resting
    for (const id of ids) expect(await notes()).not.toContain(`${id} got it`)
    for (const id of ids) await wake(asks, id)
    await work()
    for (const id of ids) {
      expect(await timesOnceOver(asks, id, `${id} got it`), id).toBe(1)
      expect(timesAsked(id), id).toBe(1)
    }
  })

  it('cuts the step if it takes too long, and the next one does it again', async () => {
    await rest()
    await work({ graceMs: 100 })
    await start(asks, 'too long')
    await expect.poll(() => timesAsked('too long')).toBe(1)
    await rest()
    expect(asked).toContain('too long, left there')
    expect(said()).not.toContain(idOf('too long'))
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
    await expect.poll(notes).toContain('sleeper waits')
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
    await expect.poll(notes).toContain('unknown to it waits')
    for (const id of changing) {
      await start(changes, id)
      await expect.poll(notes).toContain(`${id} as it was`)
    }
    await rest()
    await work({ flows: [saves] })
    await start(saves, 'known to it')
    expect(await timesOnceOver(saves, 'known to it')).toBe(1)
    await expect.poll(said).toContain('test.changes')
    await rest()
    for (const id of changing) expect(await stateOf(changes, id), id).toBe('running')
    expect(await stateOf(waits, 'unknown to it')).toBe('running')
    await wake(waits, 'unknown to it')

    stepName = 'as it is now'
    await dbos.query(
      `DELETE FROM dbos.operation_outputs WHERE workflow_uuid LIKE '%/${idOf('known to us')}'`,
    )
    await work()
    expect(await timesOnceOver(waits, 'unknown to it', 'unknown to it was woken')).toBe(1)
    for (const id of changing) {
      await expect.poll(() => stateOf(changes, id)).toBe('broken')
      expect(await notes()).not.toContain(`${id} as it is now`)
    }
  })
})

describe('whatever happens to DBOS, our database is the truth', () => {
  it.each([
    ['it was still being done', "status = 'PENDING'"],
    ['it has to be done', "status = 'ENQUEUED', queue_name = '_dbos_internal_queue'"],
  ])('does nothing again in one that is over if DBOS believes that %s', async (what, change) => {
    const id = `over, but ${what}`
    // Asleep when it is over, so that DBOS does not get to know.
    await start(waits, id)
    await expect.poll(notes).toContain(`${id} waits`)
    await rest()
    await admin.query("UPDATE flow SET state = 'finished' WHERE id = $1", [idOf(id)])
    await admin.query('DELETE FROM flow_step WHERE flow_id = $1', [idOf(id)])
    await inDbos(id, change)
    await dbos.query(`DELETE FROM dbos.operation_outputs WHERE workflow_uuid LIKE '%/${idOf(id)}'`)
    expect(await ofDbos(id)).toBe(1)
    await work({ lookEveryMs: 100 })
    // Nor does it keep when each thing happened.
    await expect.poll(() => ofDbos(id)).toBe(0)
    expect(await timesOnceOver(waits, id, `${id} waits`)).toBe(1)
  })

  it('goes on with one that DBOS believes to be over', async () => {
    await start(waits, 'not over yet')
    await expect.poll(notes).toContain('not over yet waits')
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
        await wakeFlow(tx, looks, idOf('looking'))
      })
    const times = () =>
      count(admin, `SELECT FROM flow_step WHERE flow_id = '${idOf('looking')}' AND name = 'look'`)
    await rest()
    await work({ graceMs: 0 })
    await start(looks, 'looking')
    for (const number of [1, 2]) {
      await expect.poll(times).toBe(number)
      await answer(number)
    }
    await expect.poll(times).toBe(3)
    await start(stumbles, 'has fallen')
    await expect.poll(notes).toContain('has fallen: Falla el paso «fail»')
    // This one has its answer and has been woken, but it has not got there yet, and DBOS already knows.
    await admin.query("SELECT pg_advisory_lock(hashtext('survivor'))")
    doorOf('survivor').resolve('it')
    await start(asks, 'survivor')
    await expect.poll(bench.blocked).toBe(1)
    await wake(asks, 'survivor')
    const told = `SELECT FROM dbos.notifications WHERE destination_uuid LIKE '%/${idOf('survivor')}'`
    await expect.poll(() => count(dbos, told)).toBe(1)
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

describe('once in a while', () => {
  let timesLooked = 0
  beforeAll(async () => {
    await rest()
    const listCompanies = async () => {
      timesLooked++
      return [ours, theirs]
    }
    await work({ lookEveryMs: 100, listCompanies })
  })

  it('looks at what it is doing, and does not begin it again', async () => {
    await start(asks, 'under way')
    await expect.poll(() => timesAsked('under way')).toBe(1)
    const before = timesLooked
    await expect.poll(() => timesLooked).toBeGreaterThan(before + 3)
    // What DBOS is asked to go on with waits in its queue first, and it could take longer than this.
    expect(await ofDbos('under way', "status = 'PENDING' AND queue_name IS NULL")).toBe(1)
    doorOf('under way').resolve('it')
    await wake(asks, 'under way')
    expect(await timesOnceOver(asks, 'under way', 'under way got it')).toBe(1)
    expect(timesAsked('under way')).toBe(1)
  })

  it('takes up what DBOS believes that another worker is doing, because there is no other', async () => {
    await start(waits, 'taken')
    await expect.poll(notes).toContain('taken waits')
    await inDbos('taken', "owner_xid = 'another', executor_id = 'another worker'")
    await expect.poll(() => ofDbos('taken', "executor_id = 'another worker'")).toBe(0)
    await wake(waits, 'taken')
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
    await expect.poll(notes).toContain('not over waits')
    await start(reads, 'forgotten')
    await start(breaks, 'forgotten too')
    await timesOnceOver(reads, 'forgotten')
    const left = async () => [
      (await ofDbos('forgotten')) + (await ofDbos('forgotten too')),
      await count(dbos, "SELECT FROM dbos.workflow_status WHERE status = 'SUCCESS'"),
      await count(
        dbos,
        `SELECT FROM dbos.operation_outputs WHERE workflow_uuid LIKE ANY ('{%/${idOf('forgotten')},%/${idOf('forgotten too')}}')`,
      ),
      await count(admin, 'SELECT FROM flow_step WHERE flow_id = ANY ($1)', [
        [idOf('forgotten'), idOf('forgotten too')],
      ]),
    ]
    await expect.poll(left).toEqual([0, 0, 0, 0])
    expect(await count(admin, 'SELECT FROM flow_step WHERE flow_id = $1', [idOf('not over')])).toBe(
      1,
    )
    // It is still known that it was done.
    expect(await start(reads, 'forgotten')).toBe(false)
  })
})
