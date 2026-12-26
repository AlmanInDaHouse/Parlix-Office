import { existsSync } from 'node:fs'
import { serve } from '@hono/node-server'
import { loadConfig } from './config.ts'
import { openDatabase } from './db/index.ts'
import { createEventHub } from './events/index.ts'
import { devSession } from './http/dev-session.ts'
import { createHttpApp } from './http/server.ts'

const envFile = new URL('../../../.env.local', import.meta.url)
if (existsSync(envFile)) process.loadEnvFile(envFile)

const config = loadConfig()
const database = openDatabase(config.database)
const closing: (() => Promise<unknown>)[] = []

if (config.role !== 'worker') {
  const hub = await createEventHub(database)
  const app = createHttpApp({
    database,
    hub,
    resolveSession: devSession(config.openRouterKey ? 'live' : 'simulated'),
  })
  const server = serve({ fetch: app.fetch, port: config.apiPort, hostname: '127.0.0.1' }, (info) =>
    console.info(`API en http://127.0.0.1:${info.port} (papel: ${config.role})`),
  )
  closing.push(async () => {
    if ('closeAllConnections' in server) server.closeAllConnections()
    server.close()
    await hub.close()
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
