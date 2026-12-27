/** A worker that only knows how to run errands, to be killed by its test. */
import { listCompanies } from '../../src/accounts/companies.ts'
import { loadConfig } from '../../src/config.ts'
import { openAccounts } from '../../src/db/accounts.ts'
import { openDatabase } from '../../src/db/index.ts'
import { startWorker } from '../../src/worker/index.ts'
import { errand } from './errand.ts'

const config = loadConfig().database
const accounts = openAccounts(config)
await startWorker({
  config,
  database: openDatabase(config),
  listCompanies: () => listCompanies(accounts),
  flows: [errand(process.env.OUTSIDE ?? '')],
})
