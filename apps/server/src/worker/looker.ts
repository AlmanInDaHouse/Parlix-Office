import { report } from '../report.ts'

/**
 * Gives a way to ask for a look, one at a time: asking while it looks is asking for another one afterwards.
 * If one fails it says so and looks again by itself, each time later; whoever asks in the meantime is not
 * made to wait for that. A look can be asked to be at everything, and until one of those works they all are.
 */
export function looker(
  look: (atEverything: boolean) => Promise<void>,
  stop: AbortSignal,
): (atEverything?: boolean) => void {
  let isAsked = false
  let isLooking = false
  let everything = false
  let failures = 0
  let later: NodeJS.Timeout | undefined

  async function start() {
    isLooking = true
    while (isAsked && !stop.aborted) {
      const all = everything
      isAsked = false
      everything = false
      clearTimeout(later)
      try {
        await look(all)
        failures = 0
      } catch (error) {
        if (stop.aborted) return
        report('No se ha podido mirar qué hay que hacer, y se vuelve a mirar', error)
        everything ||= all
        later = setTimeout(ask, Math.min(1000 * 2 ** failures++, 300_000)).unref()
      }
    }
    isLooking = false
  }

  function ask(atEverything = false) {
    isAsked = true
    everything ||= atEverything
    if (!isLooking) void start()
  }
  return ask
}
