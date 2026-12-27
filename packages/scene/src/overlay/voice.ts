import type { StatusKey } from '../status.ts'
import type { TagSize } from './layout.ts'

/** Who asks for somebody goes first; who is free can wait. */
export const RANK: Record<StatusKey, number> = {
  waiting_approval: 0,
  waiting_person: 1,
  stuck: 2,
  halted: 3,
  budget_stopped: 4,
  working: 5,
  done: 6,
  idle: 7,
}
/** From here on, nobody is needed: thirty agents that are fine cannot weigh more than one that is not. */
const QUIET = RANK.working

/** How many times closer than the whole office one has to be to read how each one is, and then more. */
const NEAR = 1.5
const VERY_NEAR = 2.1

export const isWaiting = (key: StatusKey) => RANK[key] <= RANK.waiting_person
export const isQuiet = (key: StatusKey) => RANK[key] >= QUIET

/** How much the bubble of an agent says. The icon is always there: colour alone says nothing. */
export function voiceOf(
  key: StatusKey,
  { closeness, isChosen }: { closeness: number; isChosen: boolean },
): TagSize {
  if (isChosen || closeness > VERY_NEAR) return 'full'
  return isQuiet(key) && closeness < NEAR ? 'icon' : 'label'
}
