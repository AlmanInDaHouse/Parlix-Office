/** A worker that only knows how to run errands, for its test to do harm to it. */
import { loadConfig } from '../../src/config.ts'
import { listCompanies, openDatabase } from '../../src/db/index.ts'
import { startWorker } from '../../src/worker/index.ts'
import { errand } from './errand.ts'

const config = loadConfig().database
await startWorker({
  config,
  database: openDatabase(config),
  listCompanies: () => listCompanies(config),
  flows: [errand(process.env.OUTSIDE ?? '')],
  askEveryMs: 200,
  // Nobody finds out here that they have lost their turn until the test lets them.
  checkEveryMs: 600_000,
})
