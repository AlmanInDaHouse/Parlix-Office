import type { PersonCard } from '@office/contracts/api'
import { and, eq, isNotNull, isNull, ne, sql } from 'drizzle-orm'
import { isUuid, type OrgTx } from '../../db/index.ts'
import { person } from './tables.ts'
import { labelOf } from './texts.ts'

export { type DirectoryTurn, findInDirectory } from './directory.ts'
export { type Duty, listDuties } from './duties.ts'
export { peopleRoutes } from './routes.ts'
export { labelOf, orNull, tidied } from './texts.ts'
export { changingPeople, lockPeople } from './turn.ts'

export async function listPersonCards(tx: OrgTx): Promise<PersonCard[]> {
  return tx
    .select({
      personId: person.id,
      name: person.name,
      jobTitle: person.jobTitle,
      departmentId: person.departmentId,
      avatar: person.avatar,
    })
    .from(person)
    .orderBy(sql`${person.name} COLLATE "es-x-icu"`, person.id)
}

/** What the record of somebody is called where it stays written, or null when there is none. */
export async function nameOfRecord(tx: OrgTx, personId: string): Promise<string | null> {
  const [record] = await tx
    .select({ name: person.name })
    .from(person)
    .where(eq(person.id, personId))
  return record ? labelOf(record.name) : null
}

/** The record of the person behind an account, when they have one. */
export async function recordOfAccount(tx: OrgTx, userId: string) {
  const [record] = await tx
    .select({ id: person.id, departmentId: person.departmentId })
    .from(person)
    .where(eq(person.userId, userId))
  return record ?? null
}

/** The record of each account that has one. */
export async function recordsByAccount(tx: OrgTx): Promise<Map<string, string>> {
  const rows = await tx
    .select({ id: person.id, userId: person.userId })
    .from(person)
    .where(isNotNull(person.userId))
  return new Map(rows.map((row) => [row.userId ?? '', row.id]))
}

/** A record and the account it belongs to. An id that is not a uuid is just one that nobody has. */
export async function findRecord(tx: OrgTx, personId: string) {
  if (!isUuid(personId)) return null
  const [record] = await tx
    .select({ id: person.id, userId: person.userId })
    .from(person)
    .where(eq(person.id, personId))
  return record ?? null
}

/** Leaves the account with this record and no other. The caller has checked that nobody else has it. */
export async function linkRecord(tx: OrgTx, userId: string, personId: string | null) {
  const updatedAt = sql`now()`
  const others = personId ? ne(person.id, personId) : undefined
  await tx
    .update(person)
    .set({ userId: null, updatedAt })
    .where(and(eq(person.userId, userId), others))
  if (!personId) return
  await tx
    .update(person)
    .set({ userId, updatedAt })
    .where(and(eq(person.id, personId), isNull(person.userId)))
}
