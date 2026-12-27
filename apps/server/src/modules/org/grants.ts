import { Permission, type PermissionGrant, type Role } from '@office/contracts/api'

export interface Standing {
  role: Role
  managedDepartmentIds: string[]
  /** The department of the person's record, when the account has one. */
  ownDepartmentId: string | null
}

/** Written out one by one: a permission added to the contract is not a manager's until someone says so. */
const BY_DEPARTMENT: Permission[] = [
  'office.edit',
  'departments.edit',
  'people.edit',
  'agents.edit',
  'agents.halt',
  'agents.chat',
  'approvals.decide',
  'budget.edit',
  'devices.edit',
  'knowledge.edit',
  'audit.read',
  'work.read',
]

/** The table of docs/specs/101-cuentas.md: what each role can do, and over which departments. */
export function grantsFor({
  role,
  managedDepartmentIds,
  ownDepartmentId,
}: Standing): PermissionGrant[] {
  switch (role) {
    case 'owner':
    case 'admin':
      return grant(Permission.options, null)
    case 'manager':
      // The orchestrator belongs to no department: whoever may ask it for something, may ask anything.
      return [...grant(BY_DEPARTMENT, managedDepartmentIds), ...grant(['tasks.request'], null)]
    case 'employee':
      return grant(['agents.chat', 'work.read'], ownDepartmentId ? [ownDepartmentId] : [])
    case 'auditor':
      return grant(['audit.read', 'work.read'], null)
  }
}

/** An empty list would read as «nowhere», and the contract asks not to send grants that grant nothing. */
function grant(permissions: Permission[], departmentIds: string[] | null): PermissionGrant[] {
  if (departmentIds?.length === 0) return []
  return permissions.map((permission) => ({ permission, departmentIds }))
}
