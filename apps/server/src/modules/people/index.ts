import type { PersonCard } from '@office/contracts/api'
import { eq } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { person } from './tables.ts'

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
    .orderBy(person.name)
}

/** The record of the person behind an account, when they have one. */
export async function recordOfAccount(tx: OrgTx, userId: string) {
  const [record] = await tx
    .select({ id: person.id, departmentId: person.departmentId })
    .from(person)
    .where(eq(person.userId, userId))
  return record ?? null
}
