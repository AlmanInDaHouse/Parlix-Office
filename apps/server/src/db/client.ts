import { Socket } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import pg, { type QueryResultRow } from 'pg'
import type { Config, DatabaseRole } from '../config.ts'
import { connectionFor } from './connection.ts'
import { askPostgres } from './outage.ts'

export interface Client {
  query<R extends QueryResultRow>(text: string): Promise<R[]>
  /** Always ends: saying goodbye to a server that is not there any more would wait for it for ever. */
  close(): Promise<void>
}

/** A connection of its own, for what a pool is no good for: to keep a turn, or to listen. */
export async function openClient(
  config: Config['database'],
  role: DatabaseRole,
  { onLost, onNotice }: { onLost?: () => void; onNotice?: (payload: string) => void } = {},
): Promise<Client> {
  const socket = new Socket()
  const client = new pg.Client({
    ...connectionFor(config, role),
    stream: () => socket,
    keepAlive: true,
    connectionTimeoutMillis: 10_000,
  })
  let isOpen = false
  const lose = () => {
    if (isOpen) onLost?.()
    isOpen = false
  }
  client.on('error', lose)
  client.on('end', lose)
  client.on('notification', ({ payload }) => payload && onNotice?.(payload))
  try {
    await askPostgres(() => client.connect())
  } catch (error) {
    socket.destroy()
    throw error
  }
  isOpen = true
  return {
    query: async (text) => (await askPostgres(() => client.query(text))).rows,
    async close() {
      isOpen = false
      await Promise.race([client.end(), wait(2000, undefined, { ref: false })])
      socket.destroy()
    },
  }
}
