/** A worker with flows that leave something failing without looking at it, which is what ends a process. */
import { setTimeout as wait } from 'node:timers/promises'
import { sql } from 'drizzle-orm'
import { loadConfig } from '../../src/config.ts'
import { type Database, openDatabase, openOutside } from '../../src/db/index.ts'
import type { Flow, FlowRun } from '../../src/flows/index.ts'
import { createSimulatedMail } from '../../src/ports/simulated-mail.ts'
import { startWorker } from '../../src/worker/index.ts'
import { note } from './errand.ts'
import { saves } from './some-flows.ts'

const SECRET = process.env.SECRET ?? ''
async function ask(flow: FlowRun, who: string) {
  const answer = await flow.step(`ask ${who}`, async () => who)
  await flow.step(`thank ${who}`, async () => answer)
}

/** Two at once, and it looks at the first one first. */
const hasty: Flow = {
  name: 'test.hasty',
  async run(flow) {
    for (const answer of [ask(flow, 'one'), ask(flow, 'other')]) await answer
  },
}
/** Something that is not a step. By the time it fails, the flow is asleep. */
const forgetful: Flow = {
  name: 'test.forgetful',
  async run(flow) {
    void failLater()
    await flow.waitForWake(3600)
  },
}
/** And something that fails when it is already over. */
const late: Flow = {
  name: 'test.late',
  async run() {
    void failLater()
  },
}
/** Its connection is cut while it asks for something that it does not wait for. That is not its fault. */
let isFirst = true
const unlucky: Flow = {
  name: 'test.unlucky',
  async run(flow, id) {
    await flow.withOrg('save', async (tx) => {
      if (isFirst) void tx.execute(sql`SELECT pg_sleep(60)`).then(() => {})
      isFirst = false
      await note(tx, `${id}, unlucky`)
    })
  },
}
/** While it saves, something of ours fails without anybody looking at it. That is not its fault either. */
let isOurFault = false
const innocent: Flow = {
  name: 'test.innocent',
  async run(flow) {
    isOurFault = true
    await flow.withOrg('save', async () => {})
  },
}
async function failLater() {
  await wait(200)
  throw new Error(SECRET)
}

const config = loadConfig().database
const sound = openDatabase(config)
const database: Database = {
  ...sound,
  withOrg(...asked) {
    // Once: it would not be the same while it closes the flow, which is not doing anything any more.
    if (isOurFault) void Promise.reject(new Error(SECRET))
    isOurFault = false
    return sound.withOrg(...asked)
  },
}
await startWorker({
  config,
  database,
  outside: openOutside(config),
  mail: createSimulatedMail(),
  flows: [saves, hasty, forgetful, late, unlucky, innocent],
  askEveryMs: 200,
})
