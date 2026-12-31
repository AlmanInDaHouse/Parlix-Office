import type { AuditEntry, Role } from '@office/contracts/api'
import type { OrgTx } from '../../db/index.ts'
import { enumerated } from '../audit/index.ts'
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
