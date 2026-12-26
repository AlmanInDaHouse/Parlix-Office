import { sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import type { Config } from '../config.ts'
import { connectionFor } from './connection.ts'

type Transaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0]

/** A transaction that already belongs to a company. Modules never see anything else. */
export type OrgTx = Transaction & { readonly orgId: string }

export interface EventNotice {
  orgId: string
  seq: number
}

export interface Database {
  /**
   * The only way into the business tables. It opens a transaction, fixes the company for as long as
   * it lasts, and row level security does the rest. Throwing inside rolls everything back.
   */
  withOrg<T>(
    orgId: string,
    fn: (tx: OrgTx) => Promise<T>,
    options?: { isolationLevel?: 'read committed' | 'repeatable read'; readOnly?: boolean },
  ): Promise<T>
  /** Calls `onNotice` after each committed event, and `onReconnect` when some may have been lost. */
  listen(handlers: {
    onNotice: (notice: EventNotice) => void
    onReconnect: () => void
  }): Promise<() => Promise<void>>
  close(): Promise<void>
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function openDatabase(config: Config['database']): Database {
  const pool = new pg.Pool({ ...connectionFor(config, 'app'), max: 10 })
  // An idle connection that drops is replaced by the pool; without a listener it would kill the process.
  pool.on('error', (error) => console.warn(`Conexión de Postgres perdida: ${error.message}`))
  const db = drizzle({ client: pool })
  const stopListening = new Set<() => Promise<void>>()

  return {
    async withOrg(orgId, fn, options = {}) {
      if (!UUID.test(orgId)) throw new Error('withOrg necesita el identificador de una empresa')
      return db.transaction(
        async (tx) => {
          await tx.execute(sql`SELECT set_config('app.org_id', ${orgId}, true)`)
          return fn(Object.assign(tx, { orgId }))
        },
        {
          isolationLevel: options.isolationLevel ?? 'read committed',
          accessMode: options.readOnly ? 'read only' : 'read write',
        },
      )
    },

    async listen(handlers) {
      const stop = await listenForEvents(config, handlers)
      stopListening.add(stop)
      return async () => {
        stopListening.delete(stop)
        await stop()
      }
    },

    async close() {
      await Promise.all([...stopListening].map((stop) => stop()))
      await pool.end()
    },
  }
}

async function listenForEvents(
  config: Config['database'],
  { onNotice, onReconnect }: Parameters<Database['listen']>[0],
) {
  let client: pg.Client | null = null
  let stopped = false
  let retry: NodeJS.Timeout | undefined

  const connect = async () => {
    const next = new pg.Client(connectionFor(config, 'app'))
    next.on('notification', ({ payload }) => {
      if (payload) onNotice(JSON.parse(payload) as EventNotice)
    })
    const lost = () => {
      if (client !== next || stopped) return
      client = null
      reconnectLater()
    }
    next.on('error', lost)
    next.on('end', lost)
    await next.connect()
    await next.query('LISTEN office_event')
    client = next
  }

  const reconnectLater = () => {
    clearTimeout(retry)
    retry = setTimeout(async () => {
      if (stopped) return
      try {
        await connect()
        onReconnect()
      } catch {
        reconnectLater()
      }
    }, 500)
  }

  await connect()
  return async () => {
    stopped = true
    clearTimeout(retry)
    await client?.end()
  }
}
