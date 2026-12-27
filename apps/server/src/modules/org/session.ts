import type { Session } from '@office/contracts/api'
import { asc, eq } from 'drizzle-orm'
import type { Identity } from '../../accounts/index.ts'
import { member, organization } from '../../accounts/tables.ts'
import type { Accounts } from '../../db/accounts.ts'
import type { Database, OrgTx } from '../../db/index.ts'
import type { ApiOptions } from '../../http/api.ts'
import { recordOfAccount } from '../people/index.ts'
import { grantsFor } from './grants.ts'
import { departmentManager } from './tables.ts'

interface SessionDependencies {
  accounts: Accounts
  database: Database
  models: Session['models']
}

/**
 * Reads everything again for every request: a role that changes or an access that is taken away counts
 * from the next one, without waiting for anybody to sign in again.
 */
export function sessionReader(dependencies: SessionDependencies): ApiOptions['readSession'] {
  return (identity, organizationId, tx) => read(dependencies, identity, organizationId, tx)
}

async function read(
  { accounts, database, models }: SessionDependencies,
  { user, activeOrganizationId }: Identity,
  organizationId: string | null,
  tx?: OrgTx,
): Promise<Session | null> {
  const companies = await accounts.db
    .select({
      ref: { id: organization.id, name: organization.name, slug: organization.slug },
      role: member.role,
    })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, user.id))
    .orderBy(asc(member.createdAt), asc(member.id))
  const inside = (id: string | null) => companies.find(({ ref }) => ref.id === id)
  // The company of a request is that one or none. Where to start is another matter: the one chosen
  // last may be gone, and then any other will do.
  const current = organizationId
    ? inside(organizationId)
    : (inside(activeOrganizationId) ?? companies[0])
  if (organizationId && !current) return null
  const session = {
    user: { id: user.id, name: user.name, email: user.email },
    organizations: companies.map(({ ref }) => ref),
    models,
  }
  if (!current) return { ...session, organization: null, role: null, personId: null, grants: [] }

  const inCompany = async (tx: OrgTx) => ({
    record: await recordOfAccount(tx, user.id),
    managedDepartmentIds: await departmentsRunBy(tx, user.id),
  })
  const { record, managedDepartmentIds } = tx
    ? await inCompany(tx)
    : await database.withOrg(current.ref.id, inCompany, { readOnly: true })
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
