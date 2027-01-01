import { complainer } from '../report.ts'
import type { Session } from './session.ts'

/** Something that nobody tells us about and has to be looked at every so often, such as whether there is new mail. */
export interface Round {
  /** For the console, when it cannot be done. */
  readonly name: string
  readonly everyMs: number
  look(signal: AbortSignal): Promise<void>
}

/**
 * Does each one for as long as the session of a worker lasts, never the same one twice at once. What fails is looked
 * at again the next time. So there is only one process looking, and if it dies, the next one starts from scratch.
 */
export function openRounds(rounds: readonly Round[], { over, during }: Session): void {
  for (const { name, everyMs, look } of rounds) {
    let complain = complainer(`No se ha podido ${name}, y se sigue intentando`)
    const go = async () => {
      try {
        await during(() => look(over))
        complain = complainer(`No se ha podido ${name}, y se sigue intentando`)
      } catch (error) {
        complain(error)
      }
      if (!over.aborted) timer = setTimeout(go, everyMs).unref()
    }
    let timer: NodeJS.Timeout = setTimeout(go).unref()
    over.addEventListener('abort', () => clearTimeout(timer), { once: true })
  }
}
