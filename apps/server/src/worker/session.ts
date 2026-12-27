import { setTimeout as wait } from 'node:timers/promises'
import type { Turn } from '../db/index.ts'

/** From when a worker takes its turn until it stops or loses it. */
export interface Session {
  /** Whatever was half way when this is aborted is as if it had never been begun: the next one does it. */
  readonly over: AbortSignal
  /**
   * For what has to finish before stopping. Once it is stopping it does not even begin, and what is cut
   * neither goes on nor fails: it is left hanging.
   */
  during<T>(work: () => Promise<T>): Promise<T>
  /** Makes sure that it still has its turn, before what would do harm if it had not. See `Turn`. */
  check(): Promise<void>
  /** Lets what is being done finish, for as long as it is told, and begins nothing else. */
  stop(graceMs: number): Promise<void>
}

export function openSession({ lost, check }: Pick<Turn, 'lost' | 'check'>): Session {
  const closed = new AbortController()
  const over = AbortSignal.any([lost, closed.signal])
  const doing = new Set<Promise<unknown>>()
  let isStopping = false
  return {
    over,
    check,
    async during(work) {
      if (isStopping || over.aborted) return forEver()
      const current = work()
      doing.add(current)
      try {
        return await current
      } catch (error) {
        if (over.aborted) return forEver()
        throw error
      } finally {
        doing.delete(current)
      }
    },
    async stop(graceMs) {
      isStopping = true
      await Promise.race([Promise.allSettled(doing), wait(graceMs, undefined, { ref: false })])
      closed.abort()
    },
  }
}

/** For what must neither go on nor fail. Nobody keeps it, so it takes up no room either. */
export const forEver = () => new Promise<never>(() => {})
