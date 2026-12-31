import type { AuditEntry, DepartmentInput, Role } from '@office/contracts/api'
import type { OrgTx } from '../../db/index.ts'
import { enumerated, fromTo, quoted } from '../audit/index.ts'
import { nameOfRecord } from '../people/index.ts'
import { listDepartmentCards } from './departments.ts'
import type { Given } from './membership.ts'

type Details = AuditEntry['details']

/** What kind of account it is, as the log says it: «propietaria», the account. */
export const ROLE_NAMES: Record<Role, string> = {
  owner: 'propietaria',
  admin: 'administradora',
  manager: 'responsable',
  employee: 'empleada',
  auditor: 'auditora',
}

/** What an account can get into, with the names that everything has now. */
export async function accessInWords(
  tx: OrgTx,
  { role, managedDepartmentIds, personId }: Given,
): Promise<Details> {
  const departments = await listDepartmentCards(tx)
  const runs = departments.filter(({ departmentId }) => managedDepartmentIds.includes(departmentId))
  return [
    { label: 'Tipo de cuenta', value: ROLE_NAMES[role] },
    {
      label: 'Departamentos que lleva',
      value: enumerated(
        runs.map(({ name }) => name),
        'ninguno',
      ),
    },
    { label: 'Ficha', value: (personId && (await nameOfRecord(tx, personId))) || 'ninguna' },
  ]
}

export const cancelledInWords = (emails: readonly string[]): Details =>
  emails.length === 0
    ? []
    : [{ label: 'Invitaciones suyas que se anulan', value: enumerated(emails, '') }]

/** What has changed of a department. Of the description, only that it has. */
export function departmentChangesInWords(before: DepartmentInput, after: DepartmentInput): Details {
  const details: Details = []
  if (before.name !== after.name) {
    details.push({ label: 'Nombre', value: fromTo(quoted(before.name), quoted(after.name)) })
  }
  if (before.color !== after.color) details.push({ label: 'Color', value: 'otro' })
  if (before.description !== after.description) {
    details.push({ label: 'Descripción', value: after.description ? 'otra' : 'ninguna' })
  }
  return details
}

type Named = readonly { name: string }[]
/** Nobody reads a hundred names in a message. */
const NAMED_MAX = 5
const fewOf = (names: string[], others: string) =>
  names.length > NAMED_MAX + 1
    ? [...names.slice(0, NAMED_MAX), `${others} ${names.length - NAMED_MAX}`]
    : names

/** Who and what is still in a department, or null when there is nothing. */
export function whatIsLeft({
  people,
  agents,
  duties,
}: Record<'people' | 'agents' | 'duties', Named>) {
  const left = [
    {
      what: 'Personas',
      names: fewOf(
        people.map(({ name }) => name),
        'otras',
      ),
    },
    {
      what: 'Agentes',
      names: fewOf(
        agents.map(({ name }) => quoted(name)),
        'otros',
      ),
    },
    {
      what: 'Responsabilidades',
      names: fewOf(
        duties.map(({ name }) => quoted(name)),
        'otras',
      ),
    },
  ]
  return (
    left
      .filter(({ names }) => names.length > 0)
      .map(({ what, names }) => `${what}: ${enumerated(names, '')}.`)
      .join(' ') || null
  )
}
