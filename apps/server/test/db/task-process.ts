/** A worker that does tasks with the simulated model, for its tests to do harm to it. */
import { loadConfig } from '../../src/config.ts'
import { openDatabase, openOutside } from '../../src/db/index.ts'
import { createEventHub } from '../../src/events/index.ts'
import { openSimulatedModels } from '../../src/modules/agents/model/simulated.ts'
import { openWorkFlows } from '../../src/modules/work/index.ts'
import { createSimulatedMail } from '../../src/ports/simulated-mail.ts'
import { openMemoryStorage } from '../../src/ports/storage.ts'
import { startWorker } from '../../src/worker/index.ts'
import { callOf } from './work.ts'

const { database: config } = loadConfig()
const database = openDatabase(config)
const models = openSimulatedModels({
  usdPerCall: 0.001,
  // Whoever is outside counts every call, and answers when they want to.
  intercept: async (turn) => {
    await fetch(`${process.env.OUTSIDE}/${encodeURIComponent(callOf(turn))}`)
    return undefined
  },
})
await startWorker({
  config,
  database,
  outside: openOutside(config),
  mail: createSimulatedMail(),
  flows: openWorkFlows({
    database,
    hub: await createEventHub(database),
    models,
    storage: openMemoryStorage(),
    outside: {},
  }),
  askEveryMs: 200,
  checkEveryMs: 600_000,
})
