import { type SQL, sql } from 'drizzle-orm'
import type { PgColumn } from 'drizzle-orm/pg-core'
import { isUuid } from '../../db/index.ts'
import { ApiFailure } from '../../http/failure.ts'

// From the last one to the first, a page at a time. What comes in meanwhile does not move what has been read.

/** Where a row is in the list. In microseconds, which is what Postgres keeps: rounded, one could be read twice or never. */
export const placeOf = (at: PgColumn | SQL) =>
  sql<string>`(extract(epoch FROM ${at}) * 1000000)::bigint::text`

/** The ones behind the last one of the page before. */
export function isBehind(cursor: string, at: PgColumn | SQL, rowId: PgColumn): SQL {
  const [, place, id = ''] = cursor.match(/^(\d{1,17})_([0-9a-f-]{36})$/) ?? []
  if (place === undefined || !isUuid(id)) {
    throw new ApiFailure('invalid', 'Esa página no existe. Vuelve a la primera.')
  }
  const moment = sql`'epoch'::timestamptz + ${place}::bigint * interval '1 microsecond'`
  return sql`(${at}, ${rowId}) < (${moment}, ${id}::uuid)`
}

/** What is asked for is one more than what is shown: it says whether there is anything left. */
export function toPage<Row extends { place: string }>(
  rows: readonly Row[],
  limit: number,
  idOf: (row: Row) => string,
): { page: Row[]; nextCursor: string | null } {
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  return { page, nextCursor: last && rows.length > limit ? `${last.place}_${idOf(last)}` : null }
}
