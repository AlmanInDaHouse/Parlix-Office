import type { PersonCard } from '@office/contracts/api'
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
