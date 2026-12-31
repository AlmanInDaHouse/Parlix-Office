import { randomUUID } from 'node:crypto'
import type { Invitation, InvitationInput, InvitationPreview } from '@office/contracts/api'
import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm'
import type { Identity, Limits } from '../../accounts/index.ts'
import { invitation, member, organization, session, user } from '../../accounts/tables.ts'
import type { Accounts, AccountsTx } from '../../db/accounts.ts'
import { isUuid } from '../../db/index.ts'
import { ApiFailure } from '../../http/failure.ts'
import { enqueueOutgoing } from '../../outbox/index.ts'
import { writeAudit } from '../audit/index.ts'
import { findRecord, linkRecord } from '../people/index.ts'
import { invitationMail } from './mails.ts'
import {
  type Asker,
  checkGiven,
  giveDepartments,
  lockCompany,
  managingMembers,
  roleIn,
} from './membership.ts'
import { invitationScope } from './tables.ts'
import { accessInWords, ROLE_NAMES } from './words.ts'

const VALID_DAYS = 7
const LISTED = 200

type InvitationRow = typeof invitation.$inferSelect
const NOT_FOUND = 'Esa invitación no existe.'

export function listInvitations(accounts: Accounts, { orgId }: Asker): Promise<Invitation[]> {
  return accounts.withOrg(orgId, (tx) => readInvitations(tx), { readOnly: true })
}

/** The invitation, what it gives and its mail, all at once: none of the three goes without the rest. */
export function createInvitation(
  { accounts, limits, webOrigin }: { accounts: Accounts; limits: Limits; webOrigin: string },
  asker: Asker,
  input: InvitationInput,
): Promise<Invitation> {
  const email = input.email.toLowerCase()
  return managingMembers(accounts, asker, async (tx) => {
    await refuseRepeated(tx, email)
    await checkGiven(tx, input, null)
    // Always by company: what one does cannot stop another from inviting the same person.
    await limits.count('invitation/company', tx.orgId, tx)
    await limits.count('invitation/inbox', `${tx.orgId} ${inboxOf(email)}`, tx)

    const id = randomUUID()
    const expiresAt = new Date(Date.now() + VALID_DAYS * 86_400_000)
    const inviterId = asker.actor.id ?? ''
    await tx
      .insert(invitation)
      .values({ id, organizationId: tx.orgId, email, role: input.role, inviterId, expiresAt })
    const scope = [
      ...[...new Set(input.managedDepartmentIds)].map((departmentId) => ({ departmentId })),
      ...(input.personId ? [{ personId: input.personId }] : []),
    ]
    if (scope.length > 0) {
      await tx.insert(invitationScope).values(scope.map((row) => ({ ...row, invitationId: id })))
    }
    const [from] = await tx
      .select({ company: organization.name, name: user.name, email: user.email })
      .from(organization)
      .innerJoin(user, eq(user.id, inviterId))
      .where(eq(organization.id, tx.orgId))
    if (!from) throw new Error('La invitación no tiene quien la envíe')
    await enqueueOutgoing(
      tx,
      `invitation:${id}`,
      invitationMail({
        to: email,
        company: from.company,
        inviter: from,
        role: input.role,
        expiresAt,
        url: `${webOrigin}/invitacion/${id}`,
      }),
    )
    await writeAudit(tx, {
      topic: 'access',
      actor: asker.actor,
      action: 'invitation.created',
      text: `ha invitado a ${email}`,
      details: await accessInWords(tx, input),
      subject: { type: 'invitation', id, label: email },
      data: {
        role: input.role,
        managedDepartmentIds: input.managedDepartmentIds,
        personId: input.personId,
      },
    })
    const [created] = await readInvitations(tx, id)
    if (!created) throw new Error('La invitación no se ha guardado')
    return created
  })
}

/** `buzon+1@` and `buzon+2@` are the same inbox. */
const inboxOf = (email: string) => email.replace(/\+[^@]*(?=@)/, '')

export function cancelInvitation(accounts: Accounts, asker: Asker, id: string): Promise<void> {
  return managingMembers(accounts, asker, async (tx) => {
    const row = await findInvitation(tx, id)
    if (row?.organizationId !== tx.orgId) throw new ApiFailure('not_found', NOT_FOUND)
    if (row.status !== 'pending') {
      throw new ApiFailure('conflict', 'Esa invitación ya no está pendiente.')
    }
    await tx.update(invitation).set({ status: 'canceled' }).where(eq(invitation.id, id))
    await writeAudit(tx, {
      topic: 'access',
      actor: asker.actor,
      action: 'invitation.cancelled',
      text: `ha anulado la invitación a ${row.email}`,
      details: [{ label: 'Tipo de cuenta', value: ROLE_NAMES[row.role] }],
      subject: { type: 'invitation', id, label: row.email },
    })
  })
}

/** Without a session: it shows what the mail already said to whoever has its link. */
export async function previewInvitation(
  { db }: Pick<Accounts, 'db'>,
  id: string,
): Promise<InvitationPreview> {
  const row = await findInvitation(db, id)
  if (!row) throw new ApiFailure('not_found', NOT_FOUND)
  const [company] = await db
    .select({ name: organization.name })
    .from(organization)
    .where(eq(organization.id, row.organizationId))
  return {
    organizationName: company?.name ?? '',
    email: row.email,
    role: row.role,
    status: statusOf(row),
  }
}

/**
 * Only for whoever has the inbox it was sent to: the link alone is not enough, because mails are
 * forwarded. This session will start in the company.
 */
export async function acceptInvitation(
  accounts: Accounts,
  { user: { id: userId }, sessionId }: Identity,
  id: string,
): Promise<void> {
  const invited = await findInvitation(accounts.db, id)
  if (!invited) throw new ApiFailure('not_found', NOT_FOUND)
  await accounts.withOrg(invited.organizationId, async (tx) => {
    // Whoever cancels it, or accepts it from another window, goes before or after, never in between.
    await lockCompany(tx)
    const [guest] = await tx.select().from(user).where(eq(user.id, userId))
    const row = await findInvitation(tx, id)
    if (!guest || !row) throw new ApiFailure('not_found', NOT_FOUND)
    if (guest.email !== row.email || !guest.emailVerified) {
      throw new ApiFailure(
        'forbidden',
        'Esta invitación es para otro correo. Entra con la cuenta que tiene el correo al que llegó.',
      )
    }
    refuseUnlessPending(row)
    if (await roleIn(tx, userId)) {
      throw new ApiFailure('conflict', 'Ya estás en esta empresa.')
    }

    const [created] = await readInvitations(tx, id)
    if (!created) throw new ApiFailure('not_found', NOT_FOUND)
    await tx.insert(member).values({ organizationId: tx.orgId, userId, role: row.role })
    await giveDepartments(tx, userId, created.managedDepartmentIds)
    // Somebody else may have got the record meanwhile. That is no reason to leave anyone outside.
    const record = created.personId ? await findRecord(tx, created.personId) : null
    if (record && !record.userId) await linkRecord(tx, userId, record.id)
    await tx.update(invitation).set({ status: 'accepted' }).where(eq(invitation.id, id))
    await tx
      .update(session)
      .set({ activeOrganizationId: tx.orgId })
      .where(eq(session.id, sessionId))
    await writeAudit(tx, {
      topic: 'access',
      actor: { type: 'user', id: userId, label: guest.name },
      action: 'invitation.accepted',
      text: 'ha aceptado la invitación y ya tiene acceso',
      details: await accessInWords(tx, created),
      subject: { type: 'invitation', id, label: row.email },
      data: { role: row.role },
    })
  })
}

/**
 * For whoever stops managing accounts: what they had sent could be their way back in. It gives back whom
 * they had invited.
 */
export async function cancelInvitationsFrom(tx: AccountsTx, userId: string): Promise<string[]> {
  const cancelled = await tx
    .update(invitation)
    .set({ status: 'canceled' })
    .where(
      and(
        eq(invitation.organizationId, tx.orgId),
        eq(invitation.inviterId, userId),
        eq(invitation.status, 'pending'),
      ),
    )
    .returning({ email: invitation.email })
  return cancelled.map(({ email }) => email)
}

async function findInvitation(db: Pick<AccountsTx, 'select'>, id: string) {
  if (!isUuid(id)) return null
  const [row] = await db.select().from(invitation).where(eq(invitation.id, id))
  return row ?? null
}

async function readInvitations(tx: AccountsTx, id?: string): Promise<Invitation[]> {
  const rows = await tx
    .select({ row: invitation, invitedBy: user.name })
    .from(invitation)
    .innerJoin(user, eq(user.id, invitation.inviterId))
    .where(and(eq(invitation.organizationId, tx.orgId), id ? eq(invitation.id, id) : undefined))
    .orderBy(desc(invitation.createdAt), desc(invitation.id))
    .limit(LISTED)
  const ids = rows.map(({ row }) => row.id)
  const scope = ids.length
    ? await tx.select().from(invitationScope).where(inArray(invitationScope.invitationId, ids))
    : []
  return rows.map(({ row, invitedBy }) => {
    const given = scope.filter(({ invitationId }) => invitationId === row.id)
    return {
      id: row.id,
      email: row.email,
      role: row.role,
      managedDepartmentIds: given.flatMap(({ departmentId }) => departmentId ?? []),
      personId: given.find(({ personId }) => personId)?.personId ?? null,
      status: statusOf(row),
      invitedBy,
      expiresAt: row.expiresAt.toISOString(),
    }
  })
}

/** Nobody marks an invitation as expired: it is, from its hour on. */
function statusOf({ status, expiresAt }: InvitationRow): Invitation['status'] {
  if (status === 'accepted') return 'accepted'
  if (status !== 'pending') return 'cancelled'
  return expiresAt.getTime() > Date.now() ? 'pending' : 'expired'
}

function refuseUnlessPending(row: InvitationRow) {
  const reasons = {
    accepted: 'Esta invitación ya se usó. Si ya no estás en la empresa, pide otra.',
    cancelled: 'Esta invitación se anuló. Si crees que es un error, pide otra a quien te invitó.',
    expired: 'Esta invitación ha caducado. Pide otra a quien te invitó.',
  }
  const status = statusOf(row)
  if (status !== 'pending') throw new ApiFailure('conflict', reasons[status])
}

async function refuseRepeated(tx: AccountsTx, email: string) {
  const inside = await tx
    .select({ id: member.id })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(and(eq(member.organizationId, tx.orgId), eq(user.email, email)))
  if (inside.length > 0) throw new ApiFailure('conflict', 'Esa persona ya está en la empresa.')
  const waiting = await tx.$count(
    invitation,
    and(
      eq(invitation.organizationId, tx.orgId),
      eq(invitation.email, email),
      eq(invitation.status, 'pending'),
      gt(invitation.expiresAt, sql`now()`),
    ),
  )
  if (waiting > 0) {
    throw new ApiFailure(
      'conflict',
      'Ese correo ya tiene una invitación pendiente. Anúlala antes de enviar otra.',
    )
  }
}
