import { type ModelPort, openOpenRouter } from '../../../ports/model.ts'
import { openSimulatedModels } from './simulated.ts'

/** Without a key it is the simulated one, and `session.models` says so (ADR 009). */
export const openModels = ({
  apiKey,
  atOnce,
}: {
  apiKey: string | null
  /** The simulated one does not take its time. For the tests: there is nobody watching the office. */
  atOnce: boolean
}): ModelPort =>
  apiKey
    ? openOpenRouter({ apiKey })
    : openSimulatedModels(atOnce ? {} : { thinkMs: 2000, wordMs: 40 })
