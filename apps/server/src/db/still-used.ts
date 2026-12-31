import pg from 'pg'
import { reasonsOf } from '../report.ts'

/** The table with rows that point to what was being deleted, when that is why Postgres refuses. */
export function stillUsedBy(error: unknown): string | null {
  for (const reason of reasonsOf(error)) {
    if (reason instanceof pg.DatabaseError) {
      return reason.code === '23503' ? (reason.table ?? null) : null
    }
  }
  return null
}
