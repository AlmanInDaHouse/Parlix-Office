import type { AuditEntry } from '@office/contracts/api'
import { enumerated } from '../audit/index.ts'

type Details = AuditEntry['details']

/** Which fields have changed, and never what they said or say: it would stay for ever. */
export const changedInWords = (fields: readonly string[]): Details =>
  fields.length > 0 ? [{ label: 'Qué ha cambiado', value: enumerated(fields, '') }] : []

/** Where there was a warning that somebody has read and accepted. */
export const acceptedInWords = (fields: readonly string[]): Details =>
  fields.length > 0
    ? [{ label: 'Avisos que se han leído y aceptado', value: enumerated(fields, '') }]
    : []

export const departmentInWords = (name: string | undefined): Details => [
  { label: 'Departamento', value: name ?? 'ninguno' },
]
