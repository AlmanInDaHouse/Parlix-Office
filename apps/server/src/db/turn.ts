import pg from 'pg'
import type { Config } from '../config.ts'
import { connectionFor } from './connection.ts'

export interface Turn {
  /** It is not ours any more when the connection that holds it is cut. */
  readonly lost: AbortSignal
  release(): Promise<void>
}

/**
 * The right to be the only worker, or null while another process has it. Postgres takes it back as soon
 * as whoever has it dies, so nobody has to notice that it did.
 */
export async function takeTurn(config: Config['database']): Promise<Turn | null> {
  const client = new pg.Client({ ...connectionFor(config, 'dbos'), keepAlive: true })
  const lost = new AbortController()
  client.on('error', () => lost.abort())
  client.on('end', () => lost.abort())
  await client.connect()
  const { rows } = await client.query<{ mine: boolean }>(
    "SELECT pg_try_advisory_lock(hashtext('parlix-office:worker')) AS mine",
  )
  if (rows[0]?.mine) return { lost: lost.signal, release: () => client.end() }
  await client.end()
  return null
}
