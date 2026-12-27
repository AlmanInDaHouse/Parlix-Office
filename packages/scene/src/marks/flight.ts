import type { SceneSelection, SceneSignal } from '../types.ts'

const TRAVEL_SECONDS = 1.5
const FADE_SECONDS = 0.7
/** What nobody has seen in this long is no longer news: telling it later would be telling it as new. */
const NEWS_MS = 4000

/**
 * The ones that have already been shown, for as long as the page is open. They are events of the
 * office: seeing the same one again when coming back to this screen would be telling something false.
 */
const everPlayed = new Set<string>()

const nameOf = ({ type, id }: SceneSelection) => `${type}:${id}`
/** Every company counts its events from one: the number alone does not say which one it is. */
export const keyOf = ({ id, from, to }: SceneSignal) => `${id} ${nameOf(from)} ${nameOf(to)}`

/** The ones that have not been shown yet. From now on they have. */
export function takeNew(signals: readonly SceneSignal[], played = everPlayed): SceneSignal[] {
  return signals.filter((signal) => {
    const key = keyOf(signal)
    const isNew = !played.has(key)
    played.add(key)
    return isNew
  })
}

/** How much of the way a signal has gone, counted with the clock of the office. */
export class Flight {
  /** From 0 to 1: where the light is. */
  at = 0
  /** From 1 to 0, once it has arrived. */
  fade = 1
  isOver = false
  #elapsed = 0
  readonly #sentAt: number
  #isSeen = false

  /** `now` is the clock of the page, in milliseconds. */
  constructor(now: number) {
    this.#sentAt = now
  }

  /** It has been waiting for somebody to look, and it has waited too long. */
  isOld(now: number) {
    return !this.#isSeen && now - this.#sentAt > NEWS_MS
  }

  advance(seconds: number, { isStill, now }: { isStill: boolean; now: number }) {
    if (this.isOld(now)) this.isOver = true
    if (this.isOver) return
    this.#isSeen = true
    if (isStill) {
      this.at = 1
      this.fade = 1
      return
    }
    this.#elapsed += seconds
    const t = Math.min(1, this.#elapsed / TRAVEL_SECONDS)
    this.at = t * t * (3 - 2 * t)
    this.fade = Math.min(1, 1 - (this.#elapsed - TRAVEL_SECONDS) / FADE_SECONDS)
    this.isOver = this.fade <= 0
  }
}
