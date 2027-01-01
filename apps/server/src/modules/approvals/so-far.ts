import { and, inArray, isNull } from 'drizzle-orm'
import { action } from './tables.ts'

/** Somebody has to decide about it, or it has to be carried out. */
export const isOpen = and(
  isNull(action.outcome),
  inArray(action.status, ['allowed', 'pending', 'approved']),
)
