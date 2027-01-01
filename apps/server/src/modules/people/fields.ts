import { isDeepStrictEqual } from 'node:util'
import { can, PersonInput, type Schedule } from '@office/contracts/api'
import { inArray } from 'drizzle-orm'
import type * as z from 'zod'
import { isUuid, type OrgTx } from '../../db/index.ts'
import { check } from '../../http/api.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure, type Issue } from '../../http/failure.ts'
import type { PersonRow } from './records.ts'
import { isTimeZone } from './schedule.ts'
import type { FreeText } from './sensitive.ts'
import { responsibility } from './tables.ts'
import { orNull, tidied } from './texts.ts'

/** What is decided about a record. The rest of its row is not up to anybody. */
export type Fields = Omit<z.output<typeof PersonInput>, 'acknowledgedFindings'>
const Fields = PersonInput.omit({ acknowledgedFindings: true })

/** As they are called in the log, in the order in which the screen asks for them. */
const LABELS: Record<keyof Fields, string> = {
  name: 'nombre',
  jobTitle: 'puesto',
  departmentId: 'departamento',
  responsibilityIds: 'responsabilidades',
  schedule: 'horario',
  channel: 'canal',
  avatar: 'figura',
}
export const labelsOf = (fields: readonly (keyof Fields)[]) => fields.map((key) => LABELS[key])

export const fieldsOf = (row: PersonRow & { duties: readonly { id: string }[] }): Fields => ({
  name: row.name,
  jobTitle: row.jobTitle,
  departmentId: row.departmentId,
  responsibilityIds: row.duties.map(({ id }) => id).toSorted(),
  schedule: row.schedule,
  channel: row.channel,
  avatar: row.avatar,
})

/** Nothing that cannot be seen, each responsibility once and the days in their order. */
export function cleaned(input: Fields): Fields {
  const { schedule, channel } = input
  const fields = check(Fields, {
    ...input,
    name: tidied(input.name),
    jobTitle: orNull(input.jobTitle),
    responsibilityIds: [...new Set(input.responsibilityIds)].toSorted(),
    schedule: schedule && { ...schedule, days: schedule.days.toSorted(byDay) },
    channel: channel && { ...channel, value: tidied(channel.value) },
  })
  if (fields.schedule && !isTimeZone(fields.schedule.timezone)) {
    const message = 'Esa zona horaria no existe. Una que sí: Europe/Madrid.'
    throw new ApiFailure('invalid', message, [{ path: ['schedule', 'timezone'], message }])
  }
  return fields
}
const byDay = (one: Schedule['days'][number], other: Schedule['days'][number]) =>
  one.day - other.day || one.from.localeCompare(other.from)

export const changesBetween = (before: Fields, after: Fields) =>
  (Object.keys(LABELS) as (keyof Fields)[]).filter(
    (key) => !isDeepStrictEqual(before[key], after[key]),
  )

/** The free texts among some fields. The time zone is not here: it has to be one that exists. */
export function textsOf(fields: Fields, among: readonly (keyof Fields)[]): FreeText[] {
  const texts: Partial<Record<keyof Fields, Pick<FreeText, 'path' | 'text'>>> = {
    name: { path: ['name'], text: fields.name },
    jobTitle: { path: ['jobTitle'], text: fields.jobTitle },
    channel: { path: ['channel', 'value'], text: fields.channel?.value },
  }
  return among.flatMap((key) => {
    const text = texts[key]
    return text ? [{ ...text, label: LABELS[key] }] : []
  })
}

/**
 * Refuses the responsibilities that do not exist and those that whoever asks cannot give. Handoffs come
 * through them, with data of clients: giving one is up to whoever runs the department of the record and
 * that of the responsibility. Taking it away only cuts, so whoever can change the record can do it.
 *
 * `asked` is the list as it was sent, so that what is wrong is found where it is.
 */
export async function refuseWhatCannotBeGiven(
  tx: OrgTx,
  { session }: Pick<OrgContext, 'session'>,
  { asked, before, after }: { asked: readonly string[]; before: Fields | null; after: Fields },
): Promise<void> {
  const ids = after.responsibilityIds.filter(isUuid)
  const rows = ids.length
    ? await tx
        .select({ id: responsibility.id, departmentId: responsibility.departmentId })
        .from(responsibility)
        .where(inArray(responsibility.id, ids))
    : []
  const departmentOf = new Map(rows.map(({ id, departmentId }) => [id, departmentId]))
  const issuesOf = (ids: readonly string[], message: string): Issue[] =>
    ids.map((id) => ({ path: ['responsibilityIds', asked.indexOf(id)], message }))

  const unknown = after.responsibilityIds.filter((id) => !departmentOf.has(id))
  if (unknown.length > 0) {
    const message = 'Esa responsabilidad no existe.'
    throw new ApiFailure('invalid', message, issuesOf(unknown, message))
  }
  const added = after.responsibilityIds.filter((id) => !before?.responsibilityIds.includes(id))
  const canGive = (id: string) =>
    can(session, 'people.edit', after.departmentId) &&
    can(session, 'people.edit', departmentOf.get(id) ?? null)
  const beyond = added.filter((id) => !canGive(id))
  if (beyond.length > 0) {
    throw new ApiFailure(
      'forbidden',
      'Una responsabilidad la pone quien lleva su departamento: por ella llegan trabajos con datos de clientes. Puedes quitarla, pero no añadirla.',
      issuesOf(beyond, 'No puedes añadirla.'),
    )
  }
}
