import { setTimeout as wait } from 'node:timers/promises'
import { sql } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Flow, FlowRun } from '../../src/flows/index.ts'
import { openBench } from './bench.ts'
import { note } from './errand.ts'
import { idOf } from './flow-ids.ts'
import type { TestDatabase } from './harness.ts'
import { startProcess, stopProcesses } from './processes.ts'
import { noteSlowly, saves } from './some-flows.ts'

const SECRET = 'lo-que-solo-sabe-la-empresa'

/** Each flow of these tests is one of these, and it is its id that says which one. */
let lateSteps: (() => Promise<unknown>)[] = []
let tries = 0
const careless: Record<string, (flow: FlowRun, id: string) => Promise<unknown>> = {
  'two at once': (flow, id) =>
    Promise.all([
      flow.withOrg('left', (tx) => note(tx, `${id}: left`)),
      flow.withOrg('right', (tx) => note(tx, `${id}: right`)),
    ]),
  'one within another': (flow, id) =>
    flow.withOrg('outer', async (tx) => {
      await flow.withOrg('inner', (other) => note(other, `${id}: inner`))
      await note(tx, `${id}: outer`)
    }),
  'does not want to know': async (flow, id) => {
    const one = flow.withOrg('one', (tx) => note(tx, `${id}: one`))
    await flow.withOrg('two', (tx) => note(tx, `${id}: two`)).catch(() => {})
    await one
    await flow.withOrg('three', (tx) => note(tx, `${id}: three`)).catch(() => {})
  },
  'never gives up': async (flow, id) => {
    for (; tries < 2_000_000; tries++) {
      const both = ['left', 'right'].map((side) =>
        flow.withOrg(side, (tx) => note(tx, `${id}: ${side}`)),
      )
      await Promise.all(both).catch(() => {})
    }
  },
  'forgets a step': async (flow, id) => {
    void flow.withOrg('save', (tx) => noteSlowly(tx, id, `${id}: saved`))
  },
  'forgets one with another within': async (flow, id) => {
    void flow.withOrg('outer', async (tx) => {
      await note(tx, `${id}: outer`)
      await wait(50)
      await flow.withOrg('inner', (other) => note(other, `${id}: inner`))
    })
  },
  'forgets a wait': async (flow) => {
    void flow.waitForWake(3600)
  },
  'looks at it later': async (flow, id) => {
    const failing = flow.step('fail', async () => {
      throw new Error(SECRET)
    })
    await wait(50)
    const problem = await failing.catch((error: Error) => error.message)
    await flow.withOrg('say so', (tx) => note(tx, `${id}: ${problem}`))
  },
  'leaves something behind': async (flow, id) => {
    lateSteps = [
      () => flow.withOrg('late', (tx) => note(tx, `${id}: late`)),
      () => flow.step('late too', async () => lateSteps.push(async () => {})),
      () => flow.waitForWake(0.01),
    ]
    await flow.withOrg('save', (tx) => note(tx, `${id}: saved`))
  },
}
const does: Flow = {
  name: 'test.does',
  run: async (flow, id) => {
    await careless[id.split(' #')[0] ?? '']?.(flow, id)
  },
}

/** Steps that fail with something of the company in their hands. */
const failures: Record<string, (flow: FlowRun) => Promise<unknown>> = {
  'a query': (flow) => flow.withOrg('ask', (tx) => tx.execute(sql`SELECT ${SECRET}::int`)),
  'what cannot be read': (flow) => flow.withOrg('read', async () => JSON.parse(SECRET)),
  'an answer from outside': (flow) =>
    flow.step('call', async () => {
      throw new Error(`no: ${SECRET}`, { cause: new TypeError(SECRET) })
    }),
  'something that is not even an error': (flow) =>
    flow.step('call', async () => {
      throw { [SECRET]: SECRET }
    }),
  'outside any step': async () => {
    throw new RangeError(SECRET)
  },
}
const fails: Flow = {
  name: 'test.fails',
  run: async (flow, id) => {
    await failures[id]?.(flow)
  },
}

const bench = openBench([saves, does, fails])
const { notes, start, stateOf, timesOnceOver } = bench
let test: TestDatabase
let admin: pg.Client
const complaints = vi.spyOn(console, 'error').mockImplementation(() => {})
const said = () => complaints.mock.calls.flat().join('\n')
const ownNotes = async (id: string) =>
  (await notes()).filter((label) => label.startsWith(`${id}: `)).map((l) => l.split(': ')[1])
const isBroken = (flow: Flow, id: string) => expect.poll(() => stateOf(flow, id)).toBe('broken')

beforeAll(async () => {
  ;({ test, admin } = await bench.open())
  await bench.work()
})
beforeEach(() => complaints.mockClear())
afterAll(async () => {
  await stopProcesses()
  await bench.close()
})

// Vitest fails if nobody answers for a promise that fails, which is what would kill the server.
describe('a flow breaks, and is told what to do, if', () => {
  it('it does two steps at once', async () => {
    await start(does, 'two at once')
    await isBroken(does, 'two at once')
    // The first one had begun: it is saved, and once.
    expect(await ownNotes('two at once')).toEqual(['left'])
    expect(said()).toContain('«right» empieza sin que haya acabado «left»')
    expect(said()).toContain('«await»')
  })

  it('it puts a step within another, and it leaves nobody without connections', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `one within another #${i}`)
    await Promise.all(ids.map((id) => start(does, id)))
    for (const id of ids) {
      await isBroken(does, id)
      expect(await ownNotes(id)).toEqual([])
    }
    expect(said()).toContain('«inner» empieza sin que haya acabado «outer»')
    await start(saves, 'after them')
    expect(await timesOnceOver(saves, 'after them')).toBe(1)
  })

  it('it does so and then pretends that nothing happened', async () => {
    await start(does, 'does not want to know')
    await isBroken(does, 'does not want to know')
    expect(await ownNotes('does not want to know')).toEqual(['one'])
  })

  it('it does so and tries again for ever, and it goes no further', async () => {
    await start(does, 'never gives up')
    await isBroken(does, 'never gives up')
    const before = tries
    expect(before).toBeLessThan(2_000_000)
    expect(await ownNotes('never gives up')).toEqual(['left'])
    await start(saves, 'after whoever never gives up')
    expect(await timesOnceOver(saves, 'after whoever never gives up')).toBe(1)
    expect(tries).toBe(before)
  })

  it('it does not wait for its last step, which is saved before', async () => {
    await admin.query("SELECT pg_advisory_lock(hashtext('forgets a step'))")
    await start(does, 'forgets a step')
    await expect.poll(bench.blocked).toBe(1)
    await wait(100)
    expect(await stateOf(does, 'forgets a step')).toBe('running')
    await admin.query("SELECT pg_advisory_unlock(hashtext('forgets a step'))")
    await isBroken(does, 'forgets a step')
    expect(await ownNotes('forgets a step')).toEqual(['saved'])
    expect(said()).toContain('sin esperar al paso «save»: le falta un «await»')
  })

  it('it does not wait for one that has another within, and it does not stay there', async () => {
    await start(does, 'forgets one with another within')
    await isBroken(does, 'forgets one with another within')
    expect(await ownNotes('forgets one with another within')).toEqual([])
    expect(said()).toContain('sin esperar al paso «outer»')
  })

  it('it goes to sleep without waiting for that', async () => {
    await start(does, 'forgets a wait')
    await isBroken(does, 'forgets a wait')
    expect(said()).toContain('le falta un «await»')
  })
})

it('a step that fails before anybody looks at it kills nobody', async () => {
  await start(does, 'looks at it later')
  expect(await timesOnceOver(does, 'looks at it later', '')).toBe(0)
  expect(await ownNotes('looks at it later')).toEqual(['Falla el paso «fail»'])
})

it('what it leaves for when it is over is not done', async () => {
  const id = 'leaves something behind'
  await start(does, id)
  expect(await timesOnceOver(does, id, `${id}: saved`)).toBe(1)
  const left = lateSteps.map((step) => step())
  await start(saves, 'after what was late')
  await timesOnceOver(saves, 'after what was late')
  expect(await Promise.race([...left, wait(100, 'nobody answers')])).toBe('nobody answers')
  expect(lateSteps).toHaveLength(3)
  expect(await ownNotes(id)).toEqual(['saved'])
  expect(await stateOf(does, id)).toBe('finished')
})

describe('the console', () => {
  it('says which flow and which step fail, how and where, and nothing of what they had', async () => {
    for (const id of Object.keys(failures)) {
      await start(fails, id)
      await isBroken(fails, id)
      expect(said(), id).toContain(`test.fails (${idOf(id)})`)
    }
    expect(said()).not.toContain(SECRET)
    for (const known of ['«ask»', '22P02', 'SELECT $1::int', '«read»', 'SyntaxError', '«call»']) {
      expect(said()).toContain(known)
    }
    for (const kind of ['TypeError', 'RangeError', 'flows-rules.test.ts:']) {
      expect(said()).toContain(kind)
    }
  })
})

it('what a flow leaves failing without looking breaks that one, and not the process nor the others', async () => {
  await bench.rest()
  const env = { PARLIX_DB_NAME: test.config.name, SECRET }
  const own = await startProcess('test/db/careless-process.ts', env, 'Worker en marcha')
  for (const name of ['test.hasty', 'test.forgetful']) {
    await start({ name }, 'careless')
    await isBroken({ name } as Flow, 'careless')
    expect(own.said()).toContain(`Se ha roto el flujo ${name} (${idOf('careless')})`)
  }
  expect(own.said()).toContain('«ask other» empieza sin que haya acabado «ask one»')
  await start({ name: 'test.late' }, 'careless')
  await expect.poll(own.said).toContain(`test.late (${idOf('careless')}) dejó sin esperar`)
  expect(await stateOf({ name: 'test.late' }, 'careless')).toBe('finished')

  await start({ name: 'test.unlucky' }, 'careless')
  await expect.poll(() => bench.cut("query LIKE '%pg_sleep(60)%'")).toBe(1)
  expect(await timesOnceOver({ name: 'test.unlucky' }, 'careless', 'careless, unlucky')).toBe(1)

  await start(saves, 'after the careless')
  expect(await timesOnceOver(saves, 'after the careless')).toBe(1)
  expect(own.said()).not.toContain(SECRET)

  // What is ours does end the process, as in any other place, and the flow stays there for the next one.
  await start({ name: 'test.innocent' }, 'careless')
  expect(await own.stop()).toBe(1)
  expect(await stateOf({ name: 'test.innocent' }, 'careless')).toBe('running')
})
