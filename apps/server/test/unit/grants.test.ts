import { can, Permission, Role } from '@office/contracts/api'
import { describe, expect, it } from 'vitest'
import { grantsFor } from '../../src/modules/org/grants.ts'

type Reach = 'all' | 'managed' | 'own' | 'none'

/** The table of docs/specs/101-cuentas.md, cell by cell. A new permission does not compile without its row. */
const TABLE: Record<Permission, Record<Role, Reach>> = {
  'office.edit': row('all', 'all', 'managed', 'none', 'none'),
  'departments.edit': row('all', 'all', 'managed', 'none', 'none'),
  'people.edit': row('all', 'all', 'managed', 'none', 'none'),
  'members.manage': row('all', 'all', 'none', 'none', 'none'),
  'agents.edit': row('all', 'all', 'managed', 'none', 'none'),
  'agents.halt': row('all', 'all', 'managed', 'none', 'none'),
  'agents.chat': row('all', 'all', 'managed', 'own', 'none'),
  'tasks.request': row('all', 'all', 'all', 'none', 'none'),
  'work.read': row('all', 'all', 'managed', 'own', 'all'),
  'approvals.decide': row('all', 'all', 'managed', 'none', 'none'),
  'budget.edit': row('all', 'all', 'managed', 'none', 'none'),
  'devices.edit': row('all', 'all', 'managed', 'none', 'none'),
  'knowledge.edit': row('all', 'all', 'managed', 'none', 'none'),
  'realview.see': row('all', 'all', 'none', 'none', 'none'),
  'audit.read': row('all', 'all', 'managed', 'none', 'all'),
}
function row(owner: Reach, admin: Reach, manager: Reach, employee: Reach, auditor: Reach) {
  return { owner, admin, manager, employee, auditor }
}

const places = { company: null, managed: 'lleva', own: 'trabaja', other: 'ajeno' }
const REACHES: Record<Reach, (keyof typeof places)[]> = {
  all: ['company', 'managed', 'own', 'other'],
  managed: ['managed'],
  own: ['own'],
  none: [],
}

describe('grantsFor', () => {
  it.each(Role.options)('gives the %s what the table says, and nothing more', (role) => {
    const grants = grantsFor({
      role,
      managedDepartmentIds: role === 'manager' ? [places.managed] : [],
      ownDepartmentId: places.own,
    })
    for (const permission of Permission.options) {
      const reached = Object.entries(places)
        .filter(([, departmentId]) => can({ grants }, permission, departmentId))
        .map(([place]) => place)
      expect(reached, permission).toEqual(REACHES[TABLE[permission][role]])
    }
  })

  it('gives nothing over a department to whoever has none: an empty list is not a grant', () => {
    const none = { managedDepartmentIds: [], ownDepartmentId: null }
    expect(grantsFor({ role: 'employee', ...none })).toEqual([])
    // The orchestrator belongs to no department, so asking it for something does not either.
    expect(grantsFor({ role: 'manager', ...none })).toEqual([
      { permission: 'tasks.request', departmentIds: null },
    ])
  })

  it('ignores departments left over from when the account was a manager', () => {
    const grants = grantsFor({
      role: 'employee',
      managedDepartmentIds: [places.managed],
      ownDepartmentId: places.own,
    })
    expect(can({ grants }, 'office.edit', places.managed)).toBe(false)
  })
})
