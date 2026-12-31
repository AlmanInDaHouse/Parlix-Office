import { setTimeout as wait } from 'node:timers/promises'
import type pg from 'pg'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { type Flow, startFlow } from '../../src/flows/index.ts'
import { openBench } from './bench.ts'
import { note } from './errand.ts'
import { idOf } from './flow-ids.ts'
import type { TestDatabase } from './harness.ts'
import { asks, doorOf, saves, timesAsked, waits } from './some-flows.ts'

/** Two marks, and in between something that takes a while: those of two at once would get mixed up. */
const works = (name: string): Flow => ({
  name,
  async run(flow, id) {
    await flow.withOrg('begin', (tx) => note(tx, `${id} begins`))
    await flow.step('outside', () => wait(20))
    await flow.withOrg('end', (tx) => note(tx, `${id} ends`))
  },
})
const [plans, writes] = [works('test.plans'), works('test.writes')]
const breaks: Flow = {
  name: 'test.breaks',
  run: async () => {
    throw new Error('se rompe')
  },
}

const bench = openBench([plans, writes, breaks, saves, waits, asks])
const { ours, theirs, count, notes, start, wake, stateOf, timesOnceOver, work, rest } = bench
let test: TestDatabase
let admin: pg.Client
let dbos: pg.Client
vi.spyOn(console, 'error').mockImplementation(() => {})

beforeAll(async () => {
  ;({ test, admin, dbos } = await bench.open())
  await work({ graceMs: 0 })
})
afterAll(() => bench.close())

const queueUp = (queue: string, flow: Flow, id: string, orgId = ours) =>
  test.database.withOrg(orgId, (tx) => startFlow(tx, flow, idOf(id), { queue }))
/** Lets one of those that ask go on until its end. */
async function finish(id: string) {
  doorOf(id).resolve('it')
  await wake(asks, id)
  await timesOnceOver(asks, id)
}

it('they go one by one, in the order in which they were asked for, whatever their names', async () => {
  const ids = ['z', 'm', 'a', 'k', 'b']
  await test.database.withOrg(ours, async (tx) => {
    for (const [i, id] of ids.entries())
      await startFlow(tx, i % 2 ? plans : writes, idOf(id), { queue: 'Ana' })
  })
  await timesOnceOver(writes, 'b')
  expect(await notes()).toEqual(ids.flatMap((id) => [`${id} begins`, `${id} ends`]))
})

it('nobody else waits for them: neither other queues, nor other companies, nor those without one', async () => {
  await queueUp('Bea', asks, 'first')
  await queueUp('Bea', asks, 'second')
  await queueUp('Carla', asks, 'of another queue')
  await queueUp('Bea', asks, 'of another company', theirs)
  await start(asks, 'on its own')
  const others = ['first', 'of another queue', 'of another company', 'on its own']
  await expect.poll(() => others.map(timesAsked)).toEqual([1, 1, 1, 1])
  expect(timesAsked('second')).toBe(0)
  await finish('first')
  await expect.poll(() => timesAsked('second')).toBe(1)
  await finish('second')
})

it('one that sleeps keeps its turn, and one that is over leaves it, also after a restart', async () => {
  await queueUp('Dora', waits, 'sleeps')
  await expect.poll(notes).toContain('sleeps waits')
  await queueUp('Dora', saves, 'behind it')
  await queueUp('Eva', asks, 'is left there')
  await expect.poll(() => timesAsked('is left there')).toBe(1)
  await queueUp('Eva', saves, 'its turn comes')
  await rest()
  await admin.query("UPDATE flow SET state = 'finished' WHERE id = $1", [idOf('is left there')])
  await work()
  expect(await timesOnceOver(saves, 'its turn comes')).toBe(1)
  expect(await stateOf(saves, 'behind it')).toBe('waiting')
  await wake(waits, 'sleeps')
  expect(await timesOnceOver(saves, 'behind it')).toBe(1)
  expect((await notes()).slice(-2)).toEqual(['sleeps was woken', 'behind it'])
})

it('one that breaks lets the next one go', async () => {
  await queueUp('Flor', breaks, 'breaks')
  await queueUp('Flor', saves, 'behind the broken one')
  expect(await timesOnceOver(saves, 'behind the broken one')).toBe(1)
  expect(await stateOf(breaks, 'breaks')).toBe('broken')
})

it('there are never two at once, although the one that came first is saved later', async () => {
  const [isAsked, isTime] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const saving = test.database.withOrg(ours, async (tx) => {
    await startFlow(tx, asks, idOf('came first'), { queue: 'Gala' })
    isAsked.resolve()
    await isTime.promise
  })
  await isAsked.promise
  await queueUp('Gala', asks, 'saved first')
  await expect.poll(() => timesAsked('saved first')).toBe(1)
  isTime.resolve()
  await saving
  // By now it has been looked at.
  await start(saves, 'saved afterwards')
  await timesOnceOver(saves, 'saved afterwards')
  expect(await stateOf(asks, 'came first')).toBe('waiting')
  const known = `SELECT FROM dbos.workflow_status WHERE workflow_uuid LIKE '%/${idOf('came first')}'`
  expect(await count(dbos, known)).toBe(0)
  await finish('saved first')
  await expect.poll(() => timesAsked('came first')).toBe(1)
  await finish('came first')
})

it('one that is called while it waits for its turn hears it when it comes', async () => {
  await queueUp('Hilda', asks, 'is busy')
  await queueUp('Hilda', waits, 'is called')
  await wake(waits, 'is called')
  await finish('is busy')
  expect(await timesOnceOver(waits, 'is called', 'is called was woken')).toBe(1)
})
