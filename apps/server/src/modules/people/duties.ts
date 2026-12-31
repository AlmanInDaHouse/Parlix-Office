import { asc, eq } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { person, personResponsibility, responsibility } from './tables.ts'

/** A responsibility and whoever has it declared. Nobody, sometimes, and sometimes more than one. */
export interface Duty {
  id: string
  name: string
  description: string | null
  departmentId: string | null
  people: { id: string; name: string }[]
}

export async function listDuties(tx: OrgTx): Promise<Duty[]> {
  const duties = await tx.select().from(responsibility).orderBy(asc(responsibility.name))
  const holders = await tx
    .select({
      responsibilityId: personResponsibility.responsibilityId,
      id: person.id,
      name: person.name,
    })
    .from(personResponsibility)
    .innerJoin(person, eq(person.id, personResponsibility.personId))
    .orderBy(asc(person.name))
  const byDuty = Map.groupBy(holders, ({ responsibilityId }) => responsibilityId)
  return duties.map(({ id, name, description, departmentId }) => ({
    id,
    name,
    description,
    departmentId,
    people: (byDuty.get(id) ?? []).map((holder) => ({ id: holder.id, name: holder.name })),
  }))
}
