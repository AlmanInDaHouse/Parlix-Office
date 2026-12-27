import { fileURLToPath } from 'node:url'
import { loadConfig, loadEnvFile } from './config.ts'
import { openAccounts } from './db/accounts.ts'
import { listCompanies, openDatabase } from './db/index.ts'
import { openModels } from './modules/agents/index.ts'
import { report } from './report.ts'

const fromRoot = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url))
loadEnvFile(fromRoot('.env.local'))
const config = loadConfig()
// In the browser tests nobody is watching the office: there the simulated one answers at once.
const models = openModels({
  apiKey: config.openRouterKey,
  atOnce: process.env.PARLIX_E2E === '1',
})
const closing: (() => Promise<unknown>)[] = []

// It ends the process, as always, but Node would write it whole, with the data that it was about.
process.on('uncaughtException', (error) => {
  report('Se para por un fallo que nadie esperaba', error)
  process.exit(1)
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
  const storage = openDiskStorage(filesOf(config.database))
  const app = createHttpApp({
    database,
    accounts,
    hub,
    auth,
    storage,
    webOrigin,
    models: models.kind,
  })
  if (config.devEntry) {
    const { DEV_ENTRY_PATH, openDevEntry } = await import('./seed/dev-entry.ts')
    openDevEntry(app, { auth, webOrigin })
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
  const { startWorker } = await import('./worker/index.ts')
  const database = openDatabase(config.database)
  const worker = await startWorker({
    config: config.database,
    database,
    listCompanies: () => listCompanies(config.database),
    // The ones that each module exports from its index.ts.
    flows: [],
  })
  closing.push(async () => {
    await worker.close()
    await database.close()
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
