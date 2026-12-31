import { type Responsibility, ResponsibilityInput } from '@office/contracts/api'
import { eq, exists, sql } from 'drizzle-orm'
import type * as z from 'zod'
import type { OrgTx } from '../../db/index.ts'
import { check, requirePermission } from '../../http/api.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { quoted, writeAudit } from '../audit/index.ts'
import { type Duty, listDuties } from './duties.ts'
import { LATER, type PeopleDependencies } from './records.ts'
import { readWarnings } from './sensitive.ts'
import { person, personResponsibility, responsibility } from './tables.ts'
import { labelOf, orNull, tidied } from './texts.ts'
import { changingPeople } from './turn.ts'
import { acceptedInWords, changedInWords, departmentInWords } from './words.ts'

type Input = z.output<typeof ResponsibilityInput>
type Fields = Omit<Input, 'acknowledgedFindings'>
const Fields = ResponsibilityInput.omit({ acknowledgedFindings: true })

const LABELS: Record<keyof Fields, string> = {
  name: 'nombre',
  description: 'descripción',
  departmentId: 'departamento',
}

const { compare } = new Intl.Collator('es')

export async function listResponsibilities(tx: OrgTx): Promise<Responsibility[]> {
  const duties = await listDuties(tx)
  return duties.toSorted((one, other) => compare(one.name, other.name)).map(toResponsibility)
}

export function createResponsibility(
  context: OrgContext,
  { acknowledgedFindings, ...input }: Input,
  { departments }: PeopleDependencies,
): Promise<Responsibility> {
  return changingPeople(context, async (tx, now) => {
    requirePermission(now, 'people.edit', input.departmentId)
    const fields = cleaned(input)
    const of = await departmentCalled(tx, fields.departmentId, departments)
    await refuseTakenName(tx, fields.name)
    const accepted = readWarnings(textsOf(fields, null), acknowledgedFindings)
    const [row] = await tx.insert(responsibility).values(fields).returning()
    if (!row) throw new Error('La responsabilidad no se ha guardado')
    await writeAudit(tx, {
      topic: 'people',
      actor: context.actor,
      action: 'responsibility.created',
      text: `ha creado la responsabilidad ${called(fields.name)}`,
      details: [...departmentInWords(of), ...acceptedInWords(accepted)],
      subject: subjectOf(row),
      departmentId: row.departmentId,
      data: { accepted },
    })
    return toResponsibility({ ...row, people: [] })
  })
}

export function updateResponsibility(
  context: OrgContext,
  responsibilityId: string,
  { acknowledgedFindings, ...input }: Input,
  { departments }: PeopleDependencies,
): Promise<Responsibility> {
  return changingPeople(context, async (tx, now) => {
    const before = await findDuty(tx, responsibilityId)
    requirePermission(now, 'people.edit', before.departmentId)
    requirePermission(now, 'people.edit', input.departmentId)
    const after = cleaned(input)
    await departmentCalled(tx, after.departmentId, departments)
    await refuseTakenName(tx, after.name, before.id)
    const accepted = readWarnings(textsOf(after, before), acknowledgedFindings)
    const changed = (Object.keys(LABELS) as (keyof Fields)[]).filter(
      (key) => before[key] !== after[key],
    )
    if (changed.length > 0) {
      await tx.update(responsibility).set(after).where(eq(responsibility.id, before.id))
      await writeAudit(tx, {
        topic: 'people',
        actor: context.actor,
        action: 'responsibility.updated',
        text: `ha cambiado la responsabilidad ${called(after.name)}`,
        details: [
          ...changedInWords(changed.map((key) => LABELS[key])),
          ...acceptedInWords(accepted),
        ],
        subject: subjectOf({ ...before, ...after }),
        departmentId: after.departmentId ?? before.departmentId,
        data: { changed, accepted },
      })
    }
    return toResponsibility({ ...before, ...after })
  })
}

/** It comes off every record that had it, and those count as changed: somebody may have one open. */
export async function deleteResponsibility(
  context: OrgContext,
  responsibilityId: string,
): Promise<void> {
  await changingPeople(context, async (tx, now) => {
    const duty = await findDuty(tx, responsibilityId)
    requirePermission(now, 'people.edit', duty.departmentId)
    const isTheirs = sql`${personResponsibility.personId} = ${person.id}
      AND ${personResponsibility.responsibilityId} = ${duty.id}`
    await tx
      .update(person)
      .set({ updatedAt: LATER })
      .where(exists(tx.select().from(personResponsibility).where(isTheirs)))
    await tx.delete(responsibility).where(eq(responsibility.id, duty.id))
    await writeAudit(tx, {
      topic: 'people',
      actor: context.actor,
      action: 'responsibility.deleted',
      text: `ha borrado la responsabilidad ${called(duty.name)}`,
      details: [],
      subject: subjectOf(duty),
      departmentId: duty.departmentId,
    })
  })
}

/** What the department of a request is called, once it is known that it exists. Undefined for none. */
export async function departmentCalled(
  tx: OrgTx,
  departmentId: string | null,
  departments: PeopleDependencies['departments'],
): Promise<string | undefined> {
  if (departmentId === null) return undefined
  const found = (await departments(tx)).find((one) => one.departmentId === departmentId)
  if (found) return found.name
  const message = 'Ese departamento no existe.'
  throw new ApiFailure('invalid', message, [{ path: ['departmentId'], message }])
}

async function findDuty(tx: OrgTx, responsibilityId: string): Promise<Duty> {
  const duty = (await listDuties(tx)).find(({ id }) => id === responsibilityId)
  if (!duty) throw new ApiFailure('not_found', 'Esa responsabilidad no existe.')
  return duty
}

async function refuseTakenName(tx: OrgTx, name: string, except?: string) {
  const [taken] = await tx
    .select({ id: responsibility.id, name: responsibility.name })
    .from(responsibility)
    .where(sql`lower(${responsibility.name}) = lower(${name})`)
  if (!taken || taken.id === except) return
  throw new ApiFailure(
    'conflict',
    `Ya hay una responsabilidad que se llama ${quoted(taken.name)}. Usa esa, o ponle otro nombre.`,
  )
}

/** Only what is new: whoever left the rest as it was has already read about it once. */
const textsOf = (after: Fields, before: Fields | null) =>
  (['name', 'description'] as const)
    .filter((key) => after[key] !== before?.[key])
    .map((key) => ({ path: [key], label: LABELS[key], text: after[key] }))

const cleaned = ({ name, description, departmentId }: Fields): Fields =>
  check(Fields, { name: tidied(name), description: orNull(description), departmentId })

const called = (name: string) => quoted(labelOf(name, 'Sin nombre'))
const subjectOf = ({ id, name }: Pick<Duty, 'id' | 'name'>) => ({
  type: 'responsibility',
  id,
  label: labelOf(name, 'Una responsabilidad'),
})
const toResponsibility = ({ people, ...duty }: Duty): Responsibility => ({
  id: duty.id,
  name: duty.name,
  description: duty.description,
  departmentId: duty.departmentId,
  personIds: people.map(({ id }) => id),
})
