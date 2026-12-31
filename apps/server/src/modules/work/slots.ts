/** How many can be at something at once. The rest wait, in order. */
export interface Slots {
  use<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T>
}

export function openSlots(many: number): Slots {
  let free = many
  const waiting: (() => void)[] = []

  async function take(signal: AbortSignal) {
    signal.throwIfAborted()
    if (free > 0) {
      free--
      return
    }
    await new Promise<void>((resolve, reject) => {
      const go = () => {
        signal.removeEventListener('abort', leave)
        resolve()
      }
      const leave = () => {
        waiting.splice(waiting.indexOf(go), 1)
        reject(signal.reason)
      }
      waiting.push(go)
      signal.addEventListener('abort', leave, { once: true })
    })
  }

  return {
    async use(signal, work) {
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
