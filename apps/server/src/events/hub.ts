import type { Database } from '../db/index.ts'

export interface Subscription {
  /** Resolves when there may be something new, or after `timeoutMs`. Says which of the two. */
  next(timeoutMs: number): Promise<'maybe-new' | 'timeout'>
  close(): void
}

export interface EventHub {
  subscribe(orgId: string): Subscription
  close(): Promise<void>
}

/**
 * One LISTEN connection per process, shared by every open stream. It only says «look again»: streams
 * read the events from the table by sequence, so a lost or repeated notice never loses or repeats one.
 */
export async function createEventHub(database: Database): Promise<EventHub> {
  const wakers = new Map<string, Set<() => void>>()
  const wake = (orgId: string) => {
    for (const waker of wakers.get(orgId) ?? []) waker()
  }

  const stop = await database.listen('office_event', {
    onNotice: ({ orgId }) => wake(orgId),
    onReconnect: () => {
      for (const orgId of wakers.keys()) wake(orgId)
    },
  })

  return {
    subscribe(orgId) {
      // A notice that arrives while the stream is busy reading is kept here until it asks again.
      let pending = false
      let resume: (() => void) | null = null
      const waker = () => {
        pending = true
        resume?.()
      }
      const group = wakers.get(orgId) ?? new Set()
      wakers.set(orgId, group.add(waker))

      return {
        next(timeoutMs) {
          return new Promise((resolve) => {
            const finish = (result: 'maybe-new' | 'timeout') => {
              clearTimeout(timer)
              resume = null
              if (result === 'maybe-new') pending = false
              resolve(result)
            }
            const timer = setTimeout(() => finish('timeout'), timeoutMs)
            if (pending) finish('maybe-new')
            else resume = () => finish('maybe-new')
          })
        },
        close() {
          group.delete(waker)
          if (group.size === 0) wakers.delete(orgId)
          resume?.()
        },
      }
    },
    close: stop,
  }
}
