import * as z from 'zod'
import type { ActionEffect } from './action.ts'

/** How far an agent may go without asking, from least to most. New agents start as `supervised`. */
export const Autonomy = z.enum(['blocked', 'supervised', 'semiautonomous', 'autonomous'])
export type Autonomy = z.infer<typeof Autonomy>

/**
 * `ask_new` asks the first time it addresses someone and not afterwards. Whatever this table says,
 * the rule of two can still ask, and permissions and budget can still refuse (ADR 008).
 */
export type AutonomyRule = 'allow' | 'ask' | 'ask_new' | 'refuse'

export const AUTONOMY_RULES: Record<Autonomy, Record<ActionEffect, AutonomyRule>> = {
  blocked: {
    read: 'allow',
    internal: 'refuse',
    external: 'refuse',
    delete: 'refuse',
    spend: 'refuse',
  },
  supervised: { read: 'allow', internal: 'allow', external: 'ask', delete: 'ask', spend: 'ask' },
  semiautonomous: {
    read: 'allow',
    internal: 'allow',
    external: 'ask_new',
    delete: 'ask',
    spend: 'ask',
  },
  autonomous: {
    read: 'allow',
    internal: 'allow',
    external: 'allow',
    delete: 'allow',
    spend: 'allow',
  },
}

export interface AutonomyLevel {
  /** What applies to whoever is below and says nothing. Null: whatever comes from above. */
  autonomy: Autonomy | null
  /** How far whoever is below may go. Null: no lower than the one above. */
  ceiling: Autonomy | null
}

const rank = (level: Autonomy) => Autonomy.options.indexOf(level)
const lowest = (a: Autonomy, b: Autonomy) => (rank(a) <= rank(b) ? a : b)

/**
 * From the company to the agent: the most specific value wins, without going over any ceiling on
 * the way. The server decides with it and the interface explains with it, so both always agree.
 */
export function effectiveAutonomy(levels: readonly AutonomyLevel[]): Autonomy {
  let value: Autonomy = 'supervised'
  let ceiling: Autonomy = 'autonomous'
  for (const level of levels) {
    if (level.autonomy) value = level.autonomy
    if (level.ceiling) ceiling = lowest(ceiling, level.ceiling)
  }
  return lowest(value, ceiling)
}
