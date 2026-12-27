import { setImmediate as letItRead, setTimeout as wait } from 'node:timers/promises'
import type { Config } from '../config.ts'
import { type Client, openClient } from './client.ts'

export interface Turn {
  /** It is not ours any more when the connection that holds it is cut, or when nobody answers there. */
  readonly lost: AbortSignal
  /** Makes sure that it still is, before what would do harm if it were not: `lost` says so when it ends. */
  check(): Promise<void>
  release(): Promise<void>
}

/** Whoever has it already gets it again, so it is also how to know that it has not been lost. */
async function ask(client: Client) {
  const [answer] = await client.query<{ mine: boolean }>(
    "SELECT pg_try_advisory_lock(hashtext('parlix-office:worker')) AS mine",
  )
  return answer?.mine === true
}

/**
 * The right to be the only worker, or null while another process has it. Postgres takes it back as soon
 * as the connection of whoever has it is over, so nobody has to notice that it died. The other way round
 * it does not always work: a connection may be cut without this side getting to know, and then somebody
 * else is the worker and this one goes on. That is why it asks from time to time.
 */
export async function takeTurn(
  config: Config['database'],
  { checkEveryMs = 15_000 } = {},
): Promise<Turn | null> {
  const lost = new AbortController()
  const client = await openClient(config, 'dbos', { onLost: () => lost.abort() })
  const isMine = await ask(client).catch(async (error) => {
    await client.close()
    throw error
  })
  if (!isMine) {
    await client.close()
    return null
  }

  let isHeld = true
  async function check() {
    const tooLate = async () => {
      await wait(checkEveryMs / 3, undefined, { ref: false })
      // If it is this process that has been busy, the answer is already there, waiting to be read.
      await letItRead()
      return false
    }
    const isStillMine = await Promise.race([ask(client).catch(() => false), tooLate()])
    if (isHeld && !isStillMine) lost.abort()
  }
  const beat = setInterval(check, checkEveryMs)
  lost.signal.addEventListener('abort', () => clearInterval(beat))
  return {
    lost: lost.signal,
    check,
    async release() {
      isHeld = false
      clearInterval(beat)
      await client.close()
    },
  }
}
