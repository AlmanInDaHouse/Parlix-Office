/** A worker that looks after the mail of clients with the Mailpit of this computer, for its tests to do harm to it. */
import { loadConfig } from '../../src/config.ts'
import { openDatabase, openOutside } from '../../src/db/index.ts'
import { createEventHub } from '../../src/events/index.ts'
import { openSimulatedModels } from '../../src/modules/agents/model/simulated.ts'
import { holdStopped, openActionFlow } from '../../src/modules/approvals/index.ts'
import { leavingMail, mailReply, openReception } from '../../src/modules/comms/index.ts'
import {
  mailFacts,
  openWorkFlows,
  tasksOfActions,
  tasksOfMail,
} from '../../src/modules/work/index.ts'
import { createMailpit } from '../../src/ports/mailpit.ts'
import { openMailpitInbox } from '../../src/ports/mailpit-inbox.ts'
import { openMemoryStorage } from '../../src/ports/storage.ts'
import { startWorker } from '../../src/worker/index.ts'
import { callOf } from './work.ts'

const { database: config, smtpPort, mailpitPort } = loadConfig()
const database = openDatabase(config)
const outside = openOutside(config)
const models = openSimulatedModels({
  usdPerCall: 0.001,
  // Whoever is outside counts every call, and says when it can go on.
  intercept: async (turn) => {
    await (await fetch(`${process.env.OUTSIDE}/${encodeURIComponent(callOf(turn))}`)).text()
    return undefined
  },
})
const tools = { 'mail.reply': mailReply }
const { look } = openReception({
  database,
  listCompanies: outside.listCompanies,
  inbox: openMailpitInbox({ apiPort: mailpitPort }),
  tasks: tasksOfMail,
})
await startWorker({
  config,
  database,
  outside,
  mail: createMailpit({ smtpPort, apiPort: mailpitPort }),
  hold: holdStopped,
  leaving: leavingMail(mailFacts),
  rounds: [{ name: 'mirar el correo', everyMs: 200, look }],
  flows: [
    ...openWorkFlows({
      database,
      hub: await createEventHub(database),
      models,
      storage: openMemoryStorage(),
      outside: tools,
    }),
    openActionFlow({ outside: tools, tasks: tasksOfActions }),
  ],
  askEveryMs: 200,
  checkEveryMs: 600_000,
})
