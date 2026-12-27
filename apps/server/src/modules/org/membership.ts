import { can, type Role } from '@office/contracts/api'
import { and, eq, inArray } from 'drizzle-orm'
import { member, organization } from '../../accounts/tables.ts'
import type { Accounts, AccountsTx } from '../../db/accounts.ts'
import { isUuid } from '../../db/index.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure, type Issue } from '../../http/failure.ts'
import { findRecord } from '../people/index.ts'
import { grantsFor } from './grants.ts'
import { department, departmentManager } from './tables.ts'

/** Who is asking. Their role is read again when the change is made. */
export type Asker = Pick<OrgContext, 'orgId' | 'actor'>

/** What an account has in a company, or what an invitation will give. */
export interface Given {
  role: Role
  managedDepartmentIds: string[]
  personId: string | null
}

const everywhere = { managedDepartmentIds: [], ownDepartmentId: null }
export const managesMembers = (role: Role | null) =>
  role !== null && can({ grants: grantsFor({ role, ...everywhere }) }, 'members.manage')

/**
 * Changes to who belongs to a company go one at a time: two that are right on their own could leave it
 * without an owner together. And whoever asks is checked again here, because the role that came with
 * the request may have been taken away while it was on its way.
 */
export function managingMembers<T>(
  accounts: Accounts,
  { orgId, actor }: Asker,
  change: (tx: AccountsTx, askerRole: Role) => Promise<T>,
): Promise<T> {
  return accounts.withOrg(orgId, async (tx) => {
    await lockCompany(tx)
    const role = actor.id ? await roleIn(tx, actor.id) : null
    if (!role || !managesMembers(role)) {
      throw new ApiFailure('forbidden', 'No tienes permiso para hacer esto.')
    }
    return change(tx, role)
  })
}

/** The next change waits here until this one is saved, and then sees it. */
export async function lockCompany(tx: AccountsTx) {
  await tx
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.id, tx.orgId))
    .for('no key update')
}

export const membershipOf = (tx: AccountsTx, userId: string) =>
  and(eq(member.organizationId, tx.orgId), eq(member.userId, userId))

export async function roleIn(tx: AccountsTx, userId: string): Promise<Role | null> {
  if (!isUuid(userId)) return null
  const [row] = await tx.select({ role: member.role }).from(member).where(membershipOf(tx, userId))
  return row?.role ?? null
}

/**
 * What is given has to exist in this company, whatever the ids say. It answers the same for what
 * exists in another one. `userId` is the account that gets it, when there is one already.
 */
export async function checkGiven(tx: AccountsTx, given: Given, userId: string | null) {
  const issues: Issue[] = []
  if (given.role !== 'manager' && given.managedDepartmentIds.length > 0) {
    const message = 'Solo un responsable lleva departamentos.'
    issues.push({ path: ['managedDepartmentIds'], message })
  }
  const ids = given.managedDepartmentIds.filter(isUuid)
  const found = ids.length
    ? await tx.select({ id: department.id }).from(department).where(inArray(department.id, ids))
    : []
  const known = new Set(found.map(({ id }) => id))
  given.managedDepartmentIds.forEach((id, index) => {
    if (known.has(id)) return
    const message = 'Ese departamento no existe en la empresa.'
    issues.push({ path: ['managedDepartmentIds', index], message })
  })
  const record = given.personId ? await findRecord(tx, given.personId) : null
  if (given.personId && !record) {
    issues.push({ path: ['personId'], message: 'Esa ficha no existe en la empresa.' })
  }
  if (issues.length > 0) throw new ApiFailure('invalid', 'Hay datos que no son válidos.', issues)
  if (record?.userId && record.userId !== userId) {
    throw new ApiFailure('conflict', 'Esa ficha ya es de otra cuenta. Quítasela antes a la otra.')
  }
}

/** Leaves the account running these departments and no others. */
export async function giveDepartments(tx: AccountsTx, userId: string, departmentIds: string[]) {
  await tx.delete(departmentManager).where(eq(departmentManager.userId, userId))
  const rows = [...new Set(departmentIds)].map((departmentId) => ({ departmentId, userId }))
  if (rows.length > 0) await tx.insert(departmentManager).values(rows)
}
