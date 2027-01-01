import type { Member, MemberInput } from '@office/contracts/api'
import { and, asc, eq, sql } from 'drizzle-orm'
import { member, session, user } from '../../accounts/tables.ts'
import type { Accounts, AccountsTx } from '../../db/accounts.ts'
import { wakeStreams } from '../../events/index.ts'
import { ApiFailure } from '../../http/failure.ts'
import { changesIn, writeAudit } from '../audit/index.ts'
import { linkRecord, recordsByAccount } from '../people/index.ts'
import { cancelInvitationsFrom } from './invitations.ts'
import {
  type Asker,
  checkGiven,
  giveDepartments,
  managesMembers,
  managingMembers,
  membershipOf,
  roleIn,
} from './membership.ts'
import { departmentManager } from './tables.ts'
import { accessInWords, cancelledInWords } from './words.ts'

export function listMembers(accounts: Accounts, { orgId }: Asker): Promise<Member[]> {
  return accounts.withOrg(orgId, (tx) => readMembers(tx), { readOnly: true })
}

export function updateMember(
  accounts: Accounts,
  asker: Asker,
  userId: string,
  input: MemberInput,
): Promise<Member> {
  return managingMembers(accounts, asker, async (tx, askerRole) => {
    const target = await findMember(tx, userId)
    if ((target.role === 'owner' || input.role === 'owner') && askerRole !== 'owner') {
      throw new ApiFailure('forbidden', 'Solo otra cuenta propietaria puede hacer esto.')
    }
    if (target.role === 'owner' && input.role !== 'owner') await refuseLastOwner(tx)
    await checkGiven(tx, input, userId)

    await tx.update(member).set({ role: input.role }).where(membershipOf(tx, userId))
    await giveDepartments(tx, userId, input.managedDepartmentIds)
    await linkRecord(tx, userId, input.personId)
    const cancelled = managesMembers(input.role) ? [] : await cancelInvitationsFrom(tx, userId)
    const updated = await findMember(tx, userId)
    await writeAudit(tx, {
      topic: 'access',
      actor: asker.actor,
      action: 'member.updated',
      text: `ha cambiado el acceso de ${target.name}`,
      details: [
        ...changesIn(await accessInWords(tx, target), await accessInWords(tx, updated)),
        ...cancelledInWords(cancelled),
      ],
      subject: { type: 'user', id: userId, label: target.name },
      data: {
        role: { from: target.role, to: updated.role },
        managedDepartmentIds: updated.managedDepartmentIds,
        personId: updated.personId,
      },
    })
    return updated
  })
}

/** They stop seeing the company at once. Their record stays, without an account. */
export function removeMember(accounts: Accounts, asker: Asker, userId: string): Promise<void> {
  return managingMembers(accounts, asker, async (tx, askerRole) => {
    const target = await findMember(tx, userId)
    if (target.role === 'owner') {
      if (askerRole !== 'owner') {
        throw new ApiFailure('forbidden', 'Solo otra cuenta propietaria puede hacer esto.')
      }
      await refuseLastOwner(tx)
    }
    const details = [
      ...(await accessInWords(tx, target)),
      ...cancelledInWords(await cancelInvitationsFrom(tx, userId)),
    ]
    // The keys of the database do the rest: departments they ran and the link to their record.
    await tx.delete(member).where(membershipOf(tx, userId))
    await tx
      .update(session)
      .set({ activeOrganizationId: null })
      .where(and(eq(session.userId, userId), eq(session.activeOrganizationId, tx.orgId)))
    await writeAudit(tx, {
      topic: 'access',
      actor: asker.actor,
      action: 'member.removed',
      text: `ha quitado el acceso a ${target.name}`,
      details,
      subject: { type: 'user', id: userId, label: target.name },
      data: { role: target.role },
    })
    await wakeStreams(tx)
  })
}

async function findMember(tx: AccountsTx, userId: string): Promise<Member> {
  const found = (await roleIn(tx, userId)) ? await readMembers(tx, userId) : []
  if (!found[0]) throw new ApiFailure('not_found', 'Esa cuenta no está en la empresa.')
  return found[0]
}

async function readMembers(tx: AccountsTx, userId?: string): Promise<Member[]> {
  const rows = await tx
    .select({
      userId: member.userId,
      name: user.name,
      email: user.email,
      role: member.role,
      joinedAt: member.createdAt,
    })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(and(eq(member.organizationId, tx.orgId), userId ? eq(member.userId, userId) : undefined))
    .orderBy(sql`${user.name} COLLATE "es-x-icu"`, asc(user.id))
  const runs = await tx
    .select({ userId: departmentManager.userId, departmentId: departmentManager.departmentId })
    .from(departmentManager)
    .orderBy(departmentManager.departmentId)
  const records = await recordsByAccount(tx)
  return rows.map((row) => ({
    ...row,
    personId: records.get(row.userId) ?? null,
    managedDepartmentIds: runs
      .filter((run) => run.userId === row.userId)
      .map((run) => run.departmentId),
    joinedAt: row.joinedAt.toISOString(),
  }))
}

async function refuseLastOwner(tx: AccountsTx) {
  const owners = await tx.$count(
    member,
    and(eq(member.organizationId, tx.orgId), eq(member.role, 'owner')),
  )
  if (owners <= 1) {
    throw new ApiFailure(
      'conflict',
      'Es la única cuenta propietaria de la empresa. Nombra antes a otra.',
    )
  }
}
