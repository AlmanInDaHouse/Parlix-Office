import { isDeepStrictEqual } from 'node:util'
import type { JsonValue } from '@office/contracts'

/** What has changed, as it was and as it is, to leave it written down. Null when nothing has. */
export function changesBetween<T extends object>(before: T, after: T) {
  const keys = (Object.keys(after) as (keyof T)[]).filter(
    (key) => !isDeepStrictEqual(before[key], after[key]),
  )
  if (keys.length === 0) return null
  const only = (all: T) =>
    Object.fromEntries(keys.map((key) => [key, all[key]])) as Record<string, JsonValue>
  return { before: only(before), after: only(after) }
}
