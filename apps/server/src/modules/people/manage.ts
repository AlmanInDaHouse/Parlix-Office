import type { Person, PersonChange, PersonInput } from '@office/contracts/api'
import { eq } from 'drizzle-orm'
import type * as z from 'zod'
import { isUuid, type OrgTx } from '../../db/index.ts'
import { requirePermission } from '../../http/api.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { type AuditRecord, writeAudit } from '../audit/index.ts'
import {
  changesBetween,
  cleaned,
  type Fields,
  fieldsOf,
  labelsOf,
  refuseWhatCannotBeGiven,
  textsOf,
} from './fields.ts'
import {
  LATER,
  noSuchRecord,
  type PeopleDependencies,
  type PersonRow,
  readPerson,
  readRows,
  viewerOf,
} from './records.ts'
import { departmentCalled } from './responsibilities.ts'
import { readWarnings } from './sensitive.ts'
import { person, personResponsibility } from './tables.ts'
import { labelOf } from './texts.ts'
import { changingPeople } from './turn.ts'
import { acceptedInWords, changedInWords, departmentInWords } from './words.ts'

export async function createPerson(
  context: OrgContext,
  { acknowledgedFindings, ...input }: z.output<typeof PersonInput>,
  dependencies: PeopleDependencies,
): Promise<Person> {
  const viewer = await viewerOf(context, dependencies)
  return changingPeople(context, async (tx, now) => {
    requirePermission(now, 'people.edit', input.departmentId)
    const fields = cleaned(input)
    const of = await departmentCalled(tx, fields.departmentId, dependencies.departments)
    const asked = input.responsibilityIds
    await refuseWhatCannotBeGiven(tx, now, { asked, before: null, after: fields })
    const everything = Object.keys(fields) as (keyof Fields)[]
    const accepted = readWarnings(textsOf(fields, everything), acknowledgedFindings)
    const { responsibilityIds, ...values } = fields
    const [row] = await tx.insert(person).values(values).returning()
    if (!row) throw new Error('La ficha no se ha guardado')
    await giveResponsibilities(tx, row.id, responsibilityIds)
    await writeAudit(tx, {
      topic: 'people',
      actor: context.actor,
      action: 'person.created',
      text: `ha creado la ficha de ${calledInside(row)}`,
      details: [...departmentInWords(of), ...acceptedInWords(accepted)],
      subject: subjectOf(row),
      departmentId: row.departmentId,
      data: { accepted },
    })
    return readPerson(tx, { ...viewer, session: now.session }, dependencies, row.id)
  })
}

export async function updatePerson(
  context: OrgContext,
  personId: string,
  { basedOn, acknowledgedFindings, ...input }: z.output<typeof PersonChange>,
  dependencies: PeopleDependencies,
): Promise<Person> {
  const viewer = await viewerOf(context, dependencies)
  return changingPeople(context, async (tx, now) => {
    const row = await findToChange(tx, personId)
    requirePermission(now, 'people.edit', row.departmentId)
    requirePermission(now, 'people.edit', input.departmentId)
    await saveRecord(tx, now, row, { basedOn, acknowledgedFindings, input }, dependencies)
    return readPerson(tx, { ...viewer, session: now.session }, dependencies, row.id)
  })
}

/** Their account, if they have one, stays with what its role gives. */
export async function deletePerson(
  context: OrgContext,
  personId: string,
  { leavePlan, forgetPerson, departments }: PeopleDependencies,
): Promise<void> {
  await changingPeople(context, async (tx, now) => {
    const row = await findToChange(tx, personId)
    requirePermission(now, 'people.edit', row.departmentId)
    const of = await departmentCalled(tx, row.departmentId, departments)
    // In this order. Whoever is looking them up has ended by the time that the record goes, and the plan is the
    // last thing that anybody takes.
    await tx.delete(person).where(eq(person.id, row.id))
    await forgetPerson(tx, row.id)
    await leavePlan(tx, { id: row.id, label: labelOf(row.name) }, context.actor)
    await writeAudit(tx, {
      topic: 'people',
      actor: context.actor,
      action: 'person.deleted',
      text: `ha borrado la ficha de ${calledInside(row)}`,
      details: departmentInWords(of),
      subject: subjectOf(row),
      departmentId: row.departmentId,
    })
  })
}

type Found = Awaited<ReturnType<typeof readRows>>[number]

/**
 * Puts in a record what somebody has decided, if it is still as they saw it. Whoever calls this knows
 * that they can change it; which responsibilities they can give is looked at here, for everybody.
 */
export async function saveRecord(
  tx: OrgTx,
  now: OrgContext,
  row: Found,
  change: { basedOn: string; acknowledgedFindings: boolean; input: Fields },
  { departments }: Pick<PeopleDependencies, 'departments'>,
): Promise<void> {
  const isTheirs = row.userId !== null && row.userId === now.session.user.id
  const before = fieldsOf(row)
  const after = cleaned(change.input)
  const changed = changesBetween(before, after)
  if (changed.length === 0) return
  // In thousandths of a second, which is all that the date they were given keeps.
  if (row.updatedAt.getTime() !== Date.parse(change.basedOn)) {
    const whose = isTheirs ? 'tu ficha' : `la ficha de ${row.name}`
    throw new ApiFailure(
      'conflict',
      `Alguien ha cambiado ${whose} mientras la tenías abierta. Ábrela otra vez para no deshacer lo suyo.`,
    )
  }
  await departmentCalled(tx, after.departmentId, departments)
  const asked = change.input.responsibilityIds
  await refuseWhatCannotBeGiven(tx, now, { asked, before, after })
  const accepted = readWarnings(textsOf(after, changed), change.acknowledgedFindings)
  const { responsibilityIds, ...values } = after
  await tx
    .update(person)
    .set({ ...values, updatedAt: LATER })
    .where(eq(person.id, row.id))
  if (changed.includes('responsibilityIds')) {
    await giveResponsibilities(tx, row.id, responsibilityIds)
  }
  await writeAudit(tx, {
    topic: 'people',
    actor: now.actor,
    action: 'person.updated',
    text: isTheirs ? 'ha corregido su ficha' : `ha cambiado la ficha de ${calledInside(after)}`,
    details: [...changedInWords(labelsOf(changed)), ...acceptedInWords(accepted)],
    subject: subjectOf({ id: row.id, name: after.name }),
    departmentId: after.departmentId ?? before.departmentId,
    data: { changed, accepted },
  })
}

/**
 * Until the end, because an account can be given a record without waiting for its turn here. An agent can still
 * look them up meanwhile: only deleting it keeps them from being found.
 */
export async function findToChange(tx: OrgTx, personId: string): Promise<Found> {
  if (!isUuid(personId)) throw noSuchRecord()
  const is = eq(person.id, personId)
  await tx.select({ id: person.id }).from(person).where(is).for('no key update')
  const [row] = await readRows(tx, is)
  if (!row) throw noSuchRecord()
  return row
}

async function giveResponsibilities(tx: OrgTx, personId: string, ids: readonly string[]) {
  await tx.delete(personResponsibility).where(eq(personResponsibility.personId, personId))
  if (ids.length === 0) return
  await tx
    .insert(personResponsibility)
    .values(ids.map((responsibilityId) => ({ personId, responsibilityId })))
}

const calledInside = ({ name }: Pick<PersonRow, 'name'>) => labelOf(name, 'una persona')
const subjectOf = ({ id, name }: Pick<PersonRow, 'id' | 'name'>): AuditRecord['subject'] => ({
  type: 'person',
  id,
  label: labelOf(name),
})
