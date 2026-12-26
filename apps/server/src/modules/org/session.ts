import type { Session } from '@office/contracts/api'
import { asc, eq } from 'drizzle-orm'
import type { Auth, Identity } from '../../accounts/index.ts'
import { member, organization } from '../../accounts/tables.ts'
import type { Accounts, Database, OrgTx } from '../../db/index.ts'
import type { SessionResolver } from '../../http/context.ts'
import { recordOfAccount } from '../people/index.ts'
import { grantsFor } from './grants.ts'
import { departmentManager } from './tables.ts'

export interface SessionDependencies {
  auth: Auth
  accounts: Accounts
  database: Database
  models: Session['models']
}

/**
 * Reads everything again for every request: a role that changes or an access that is taken away counts
 * from the next one, without waiting for anybody to sign in again.
 */
export function sessionResolver({ auth, ...rest }: SessionDependencies): SessionResolver {
  return async (request) => {
    const identity = await auth.identify(request)
    return identity && describe(identity, rest)
  }
}

async function describe(
  { user, activeOrganizationId }: Identity,
  { accounts, database, models }: Omit<SessionDependencies, 'auth'>,
): Promise<Session> {
  const companies = await accounts.db
    .select({
      ref: { id: organization.id, name: organization.name, slug: organization.slug },
      role: member.role,
    })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, user.id))
    .orderBy(asc(member.createdAt), asc(member.id))
  // The one chosen last may be gone. Whoever loses a company goes on in another, if there is one.
  const current = companies.find(({ ref }) => ref.id === activeOrganizationId) ?? companies[0]
  const session = {
    user: { id: user.id, name: user.name, email: user.email },
    organizations: companies.map(({ ref }) => ref),
    models,
  }
  if (!current) return { ...session, organization: null, role: null, personId: null, grants: [] }

  const { record, managedDepartmentIds } = await database.withOrg(
    current.ref.id,
    async (tx) => ({
      record: await recordOfAccount(tx, user.id),
      managedDepartmentIds: await departmentsRunBy(tx, user.id),
    }),
    { readOnly: true },
  )
  return {
    ...session,
    organization: current.ref,
    role: current.role,
    personId: record?.id ?? null,
    grants: grantsFor({
      role: current.role,
      managedDepartmentIds,
      ownDepartmentId: record?.departmentId ?? null,
    }),
  }
}

async function departmentsRunBy(tx: OrgTx, userId: string) {
  const rows = await tx
    .select({ id: departmentManager.departmentId })
    .from(departmentManager)
    .where(eq(departmentManager.userId, userId))
  return rows.map((row) => row.id)
}
