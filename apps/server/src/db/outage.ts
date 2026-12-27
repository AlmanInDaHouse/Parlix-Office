import { setTimeout as wait } from 'node:timers/promises'

/** Of Postgres: connection lost, too many of them, shutting down, starting up, and turns lost to others. */
const PASSING = /^(08|53300|57P0[1-3]|40001|40P01|ECONN|EPIPE|ETIMEDOUT)/

/** Whether it failed for a reason that passes by itself, so that the same can be asked again. */
export function isOutage(error: unknown): boolean {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if (PASSING.test(String((cause as { code?: unknown }).code ?? ''))) return true
    if (cause.message.startsWith('Connection terminated')) return true
  }
  return false
}

/**
 * For whoever cannot give up because Postgres is restarting: does it again until it works, until it fails
 * for another reason or until it is told to stop. It may have been saved before the cut, so it has to be
 * something that can be repeated.
 */
export async function insist<T>(work: () => Promise<T>, stop: AbortSignal): Promise<T> {
  for (let tries = 1; ; tries++) {
    stop.throwIfAborted()
    try {
      return await work()
    } catch (error) {
      if (!isOutage(error)) throw error
      if (tries === 8) console.warn('Postgres lleva un rato sin contestar. Se sigue intentando.')
      await wait(Math.min(50 * 2 ** tries, 5000), undefined, { signal: stop }).catch(() => {})
    }
  }
}
