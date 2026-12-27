import type { SceneSignal } from '../types.ts'

/** The ones that have not been shown yet. From now on they have. */
export function takeNew(signals: readonly SceneSignal[], played: Set<number>): SceneSignal[] {
  return signals.filter(({ id }) => {
    const isNew = !played.has(id)
    played.add(id)
    return isNew
  })
}
