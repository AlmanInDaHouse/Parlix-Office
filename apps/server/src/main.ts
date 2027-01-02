import { fileURLToPath } from 'node:url'
import { loadConfig, loadEnvFile } from './config.ts'
import { openAccounts } from './db/accounts.ts'
import { openDatabase, openOutside } from './db/index.ts'
import { openModels } from './modules/agents/index.ts'
import type { OutsideTools } from './modules/approvals/index.ts'
import { mailReply } from './modules/comms/index.ts'
import { report } from './report.ts'

const fromRoot = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url))
loadEnvFile(fromRoot('.env.local'))
const config = loadConfig()
// In the browser tests nobody is watching the office: there the simulated one answers at once.
const models = openModels({
  apiKey: config.openRouterKey,
  atOnce: process.env.PARLIX_E2E === '1',
})
/** How each tool that reaches outside the company is done. */
const outsideTools: OutsideTools = { 'mail.reply': mailReply }
const closing: (() => Promise<unknown>)[] = []

/** What cannot be left for later when something fails that nobody expected. */
let beforeEnding = async () => {}

// It ends the process, as always, but Node would write it whole, with the data that it was about.
process.on('uncaughtException', (error) => {
  report('Se para por un fallo que nadie esperaba', error)
  const end = () => process.exit(1)
  setTimeout(end, 5000)
  beforeEnding().then(end, end)
})

// Each role loads only its own part: the API does not need DBOS, nor the worker what serves the API. Each
// has its own connections too: when the worker takes up everything at once, whoever asks does not wait.
if (config.role !== 'worker') {
  const database = openDatabase(config.database)
  const accounts = openAccounts(config.database)
  const { serve } = await import('@hono/node-server')
  const { createAuth, forgetOnTime, readAuthSecret } = await import('./accounts/index.ts')
  const { createEventHub } = await import('./events/index.ts')
  const { createHttpApp } = await import('./http/server.ts')
  const { filesOf, openDiskStorage } = await import('./ports/storage.ts')
  const hub = await createEventHub(database)
  const webOrigin = `http://localhost:${config.webPort}`
  const secret = readAuthSecret(config.authSecret, fromRoot('data/auth-secret'))
  const auth = createAuth({ accounts, webOrigin, secret })
  const { devEntry } = config
  const app = await createHttpApp({
    database,
    accounts,
    hub,
    auth,
    storage: openDiskStorage(filesOf(config.database)),
    outside: outsideTools,
    webOrigin,
    models: models.kind,
    devEntry,
  })
  if (devEntry) {
    const { DEV_ENTRY_PATH } = await import('./seed/dev-entry.ts')
    console.warn(
      `Puerta de desarrollo: ${webOrigin}${DEV_ENTRY_PATH} entra como Marta sin contraseña`,
    )
  }
  const server = serve({ fetch: app.fetch, port: config.apiPort, hostname: '127.0.0.1' }, (info) =>
    console.info(`API en http://127.0.0.1:${info.port} (papel: ${config.role})`),
  )
  const stopForgetting = forgetOnTime(accounts)
  closing.push(async () => {
    stopForgetting()
    if ('closeAllConnections' in server) server.closeAllConnections()
    server.close()
    await hub.close()
    await Promise.all([accounts.close(), database.close()])
  })
}
if (config.role !== 'api') {
  const { createMailpit } = await import('./ports/mailpit.ts')
  const { openMailpitInbox } = await import('./ports/mailpit-inbox.ts')
  const { closeItsFlow, startWorker } = await import('./worker/index.ts')
  const { createEventHub } = await import('./events/index.ts')
  const { sweepOnTime } = await import('./modules/knowledge/index.ts')
  const { holdStopped, openActionFlow } = await import('./modules/approvals/index.ts')
  const { leavingMail, openReception } = await import('./modules/comms/index.ts')
  const { mailFacts, openWorkFlows, tasksOfActions, tasksOfMail } = await import(
    './modules/work/index.ts'
  )
  const { filesOf, openDiskStorage } = await import('./ports/storage.ts')
  beforeEnding = closeItsFlow
  const database = openDatabase(config.database)
  const outside = openOutside(config.database)
  const storage = openDiskStorage(filesOf(config.database))
  // Whoever stops an agent does it through the API: this is how it gets here half way through a call.
  const hub = await createEventHub(database)
  const { listCompanies } = outside
  const inbox = openMailpitInbox({ apiPort: config.mailpitPort })
  const reception = openReception({ database, listCompanies, inbox, tasks: tasksOfMail })
  const worker = await startWorker({
    config: config.database,
    database,
    outside,
    mail: createMailpit({ smtpPort: config.smtpPort, apiPort: config.mailpitPort }),
    hold: holdStopped,
    leaving: leavingMail(mailFacts),
    rounds: [{ name: 'mirar si han escrito los clientes', everyMs: 2000, look: reception.look }],
    // The ones that each module exports from its index.ts.
    flows: [
      ...openWorkFlows({ database, hub, models, storage, outside: outsideTools }),
      openActionFlow({ outside: outsideTools, tasks: tasksOfActions }),
    ],
  })
  const stopSweeping = sweepOnTime({ database, storage, listCompanies })
  closing.push(async () => {
    stopSweeping()
    await worker.close()
    await hub.close()
    await Promise.all([database.close(), outside.close()])
  })
}

// In every process: somebody has to notice when the one that has died is the one that works. With its own
// connections, because the worker cuts its own ones when it loses its turn.
{
  const { watchOnTime } = await import('./modules/work/index.ts')
  const database = openDatabase(config.database)
  const outside = openOutside(config.database)
  const stopWatching = watchOnTime({ database, listCompanies: outside.listCompanies })
  closing.push(async () => {
    await stopWatching()
    await Promise.all([database.close(), outside.close()])
  })
}

let stopping = false
async function shutdown() {
  if (stopping) return
  stopping = true
  // Dying half way loses nothing: whoever comes next goes on from there. Hanging would.
  setTimeout(() => process.exit(1), 15_000).unref()
  await Promise.allSettled(closing.map((close) => close()))
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
