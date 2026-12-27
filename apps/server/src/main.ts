import { fileURLToPath } from 'node:url'
import { listCompanies } from './accounts/companies.ts'
import { loadConfig, loadEnvFile } from './config.ts'
import { openAccounts } from './db/accounts.ts'
import { openDatabase } from './db/index.ts'

const fromRoot = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url))
loadEnvFile(fromRoot('.env.local'))
const config = loadConfig()
const database = openDatabase(config.database)
const accounts = openAccounts(config.database)
const closing: (() => Promise<unknown>)[] = []

// Each role loads only its own part: the API does not need DBOS, nor the worker what serves the API.
if (config.role !== 'worker') {
  const { serve } = await import('@hono/node-server')
  const { createAuth, forgetOnTime, readAuthSecret } = await import('./accounts/index.ts')
  const { createEventHub } = await import('./events/index.ts')
  const { createHttpApp } = await import('./http/server.ts')
  const hub = await createEventHub(database)
  const webOrigin = `http://localhost:${config.webPort}`
  const secret = readAuthSecret(config.authSecret, fromRoot('data/auth-secret'))
  const auth = createAuth({ accounts, webOrigin, secret })
  const models = config.openRouterKey ? 'live' : 'simulated'
  const app = createHttpApp({ database, accounts, hub, auth, webOrigin, models })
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
  })
}
if (config.role !== 'api') {
  const { startWorker } = await import('./worker/index.ts')
  const worker = await startWorker({
    config: config.database,
    database,
    listCompanies: () => listCompanies(accounts),
    // The ones that each module exports from its index.ts.
    flows: [],
  })
  closing.push(worker.close)
}

let stopping = false
async function shutdown() {
  if (stopping) return
  stopping = true
  // Dying half way loses nothing: whoever comes next goes on from there. Hanging would.
  setTimeout(() => process.exit(1), 15_000).unref()
  await Promise.allSettled(closing.map((close) => close()))
  await Promise.all([accounts.close(), database.close()])
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
