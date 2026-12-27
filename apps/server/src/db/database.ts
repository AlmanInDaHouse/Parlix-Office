import type { Config } from '../config.ts'
import { complainer } from '../report.ts'
import { type Client, openClient } from './client.ts'
import { drizzleOn, openPool } from './connection.ts'
import { inOrgTransaction, type OrgTransactionOptions, type OrgTx } from './org-transaction.ts'

/** What is said on each channel of Postgres. A notice only means «look again»: what counts is written. */
export interface Notices {
  office_event: { orgId: string; seq: number }
  /** Without a company, it is the mail of the accounts. */
  work: { table: 'flow'; orgId: string } | { table: 'outbox'; orgId: string | null }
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
  /** Undoes whatever is half way and waits for nobody: see `Connections`. It can go on being used. */
  cut(): void
  close(): Promise<void>
}

export function openDatabase(config: Config['database']): Database {
  const connections = openPool(config, 'app', { max: 10 })
  const db = drizzleOn(connections)
  const stopListening = new Set<() => Promise<void>>()

  return {
    withOrg: (orgId, fn, options) => inOrgTransaction(db, orgId, fn, options),
    cut: connections.cut,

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
      await connections.pool.end()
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
  let client: Client | null = null
  let stopped = false
  let retry: NodeJS.Timeout | undefined
  const what = `No se oyen los avisos de «${channel}», y se vuelve a intentar`
  let complain = complainer(what)

  const connect = async () => {
    const next = await openClient(config, 'app', {
      onNotice: (payload) => onNotice(JSON.parse(payload)),
      onLost() {
        if (client !== next || stopped) return
        client = null
        reconnectLater()
      },
    })
    try {
      await next.query(`LISTEN ${channel}`)
    } catch (error) {
      await next.close()
      throw error
    }
    // Told to stop while it was coming back.
    if (stopped) return next.close()
    client = next
  }

  const reconnectLater = () => {
    clearTimeout(retry)
    retry = setTimeout(async () => {
      if (stopped) return
      try {
        await connect()
        complain = complainer(what)
        onReconnect()
      } catch (error) {
        complain(error)
        reconnectLater()
      }
    }, 500)
  }

  await connect()
  return async () => {
    stopped = true
    clearTimeout(retry)
    await client?.close()
  }
}
