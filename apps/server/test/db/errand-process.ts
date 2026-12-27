/** A worker that knows how to run errands and to send mail, for its tests to do harm to it. */
import { loadConfig } from '../../src/config.ts'
import { openDatabase, openOutside } from '../../src/db/index.ts'
import { createMailpit } from '../../src/ports/mailpit.ts'
import { startWorker } from '../../src/worker/index.ts'
import { errand } from './errand.ts'

const { database: config, smtpPort, mailpitPort } = loadConfig()
await startWorker({
  config,
  database: openDatabase(config),
  outside: openOutside(config),
  mail: createMailpit({ smtpPort, apiPort: mailpitPort, storingMs: 300 }),
  flows: [errand(process.env.OUTSIDE ?? '')],
  askEveryMs: 200,
  // Unless it is told otherwise, it does not find out that it has lost its turn until the test lets it.
  checkEveryMs: Number(process.env.CHECK_EVERY_MS ?? 600_000),
})
