import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { createAuth, readAuthSecret } from './accounts/index.ts'
import { loadConfig, loadEnvFile } from './config.ts'
import { openAccounts, openDatabase } from './db/index.ts'
import { createEventHub } from './events/index.ts'
import { createHttpApp } from './http/server.ts'
import { sessionResolver } from './modules/org/index.ts'

const fromRoot = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url))
loadEnvFile(fromRoot('.env.local'))
const config = loadConfig()
const database = openDatabase(config.database)
const closing: (() => Promise<unknown>)[] = []

if (config.role !== 'worker') {
  const hub = await createEventHub(database)
  const accounts = openAccounts(config.database)
  const webOrigin = `http://localhost:${config.webPort}`
  const secret = readAuthSecret(config.authSecret, fromRoot('data/auth-secret'))
  const auth = createAuth({ accounts, webOrigin, secret })
  const models = config.openRouterKey ? 'live' : 'simulated'
  const app = createHttpApp({
    database,
    accounts,
    hub,
    auth,
    webOrigin,
    resolveSession: sessionResolver({ auth, accounts, database, models }),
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
  closing.push(async () => {
    if ('closeAllConnections' in server) server.closeAllConnections()
    server.close()
    await Promise.all([hub.close(), accounts.close()])
  })
}
if (config.role !== 'api') {
  console.info('Worker: todavía no hay flujos que ejecutar. Llegan en la fase 3 con DBOS.')
}

let stopping = false
async function shutdown() {
  if (stopping) return
  stopping = true
  await Promise.allSettled(closing.map((close) => close()))
  await database.close()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
