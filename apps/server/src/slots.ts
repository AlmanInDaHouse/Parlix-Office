/** How many can be at something at once. The rest wait, in order. */
export interface Slots {
  /** Whoever waits leaves when the signal says so. Without one, nobody makes them leave. */
  use<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T>
}

export function openSlots(many: number): Slots {
  let free = many
  const waiting: (() => void)[] = []

  async function take(signal?: AbortSignal) {
    signal?.throwIfAborted()
    if (free > 0) {
      free--
      return
    }
    await new Promise<void>((resolve, reject) => {
      const go = () => {
        signal?.removeEventListener('abort', leave)
        resolve()
      }
      const leave = () => {
        waiting.splice(waiting.indexOf(go), 1)
        reject(signal?.reason)
      }
      waiting.push(go)
      signal?.addEventListener('abort', leave, { once: true })
    })
  }

  return {
    async use(work, signal) {
      await take(signal)
      try {
        return await work()
      } finally {
        // Straight to the next one: if it went back to the pile, somebody newer could take it first.
        const next = waiting.shift()
        if (next) next()
        else free++
      }
    },
  }
}
