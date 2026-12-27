import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import type { Config } from '../config.ts'
import { connectionFor, openPool } from './connection.ts'
import { inOrgTransaction, type OrgTransactionOptions, type OrgTx } from './org-transaction.ts'

/** What is said on each channel of Postgres. A notice only means «look again»: what counts is written. */
export interface Notices {
  office_event: { orgId: string; seq: number }
  work: { orgId: string }
}

export interface Database {
  /**
   * The only way into the business tables. It opens a transaction, fixes the company for as long as
   * it lasts, and row level security does the rest. Throwing inside rolls everything back.
   */
  withOrg<T>(
    orgId: string,
    fn: (tx: OrgTx) => Promise<T>,
    options?: OrgTransactionOptions,
  ): Promise<T>
  /** Calls `onNotice` for what is said there once saved, and `onReconnect` when some may have been lost. */
  listen<C extends keyof Notices>(
    channel: C,
    handlers: { onNotice: (notice: Notices[C]) => void; onReconnect: () => void },
  ): Promise<() => Promise<void>>
  close(): Promise<void>
}

export function openDatabase(config: Config['database']): Database {
  const pool = openPool(config, 'app', 10)
  const db = drizzle({ client: pool })
  const stopListening = new Set<() => Promise<void>>()

  return {
    withOrg: (orgId, fn, options) => inOrgTransaction(db, orgId, fn, options),

    async listen(channel, handlers) {
      const stop = await listenTo(config, channel, handlers as Handlers)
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

interface Handlers {
  onNotice: (notice: unknown) => void
  onReconnect: () => void
}

async function listenTo(
  config: Config['database'],
  channel: keyof Notices,
  { onNotice, onReconnect }: Handlers,
) {
  let client: pg.Client | null = null
  let stopped = false
  let retry: NodeJS.Timeout | undefined

  const connect = async () => {
    const next = new pg.Client(connectionFor(config, 'app'))
    next.on('notification', ({ payload }) => {
      if (payload) onNotice(JSON.parse(payload))
    })
    const lost = () => {
      if (client !== next || stopped) return
      client = null
      reconnectLater()
    }
    next.on('error', lost)
    next.on('end', lost)
    await next.connect()
    await next.query(`LISTEN ${channel}`)
    // Told to stop while it was coming back.
    if (stopped) return next.end()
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
