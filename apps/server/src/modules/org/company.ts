import { randomInt, randomUUID } from 'node:crypto'
import { and, eq, exists } from 'drizzle-orm'
import type { Identity, Limits } from '../../accounts/index.ts'
import { member, organization, session } from '../../accounts/tables.ts'
import type { Accounts } from '../../db/accounts.ts'
import { isUuid } from '../../db/index.ts'
import { ApiFailure } from '../../http/failure.ts'
import { furnishCompany } from '../../seed/new-company.ts'
import { quoted, writeAudit } from '../audit/index.ts'

/** The company, its owner and its orchestrator: all three or none. This session will start in it. */
export async function createCompany(
  { accounts, limits }: { accounts: Accounts; limits: Limits },
  { user, sessionId }: Identity,
  name: string,
): Promise<string> {
  const id = randomUUID()
  await accounts.withOrg(id, async (tx) => {
    await limits.count('company/account', user.id, tx)
    await tx.insert(organization).values({ id, name, slug: slugFor(name) })
    await tx.insert(member).values({ organizationId: id, userId: user.id, role: 'owner' })
    await furnishCompany(tx)
    await writeAudit(tx, {
      topic: 'access',
      actor: { type: 'user', id: user.id, label: user.name },
      action: 'organization.created',
      text: `ha creado la empresa ${quoted(name)}`,
      details: [],
      subject: { type: 'organization', id, label: name },
    })
    await tx.update(session).set({ activeOrganizationId: id }).where(eq(session.id, sessionId))
  })
  return id
}

/** With which of their companies this session starts. What is already open stays where it was. */
export async function switchCompany(
  { db }: Pick<Accounts, 'db'>,
  { user, sessionId }: Identity,
  organizationId: string,
): Promise<void> {
  const membership = db
    .select({ id: member.id })
    .from(member)
    .where(and(eq(member.organizationId, organizationId), eq(member.userId, user.id)))
  const moved = isUuid(organizationId)
    ? await db
        .update(session)
        .set({ activeOrganizationId: organizationId })
        .where(and(eq(session.id, sessionId), exists(membership)))
    : null
  if (!moved?.rowCount) {
    throw new ApiFailure('not_found', 'Esa empresa no existe o no perteneces a ella.')
  }
}

/** Always with a random ending: otherwise it would tell that another company has the same name. */
function slugFor(name: string) {
  const words = name
    .normalize('NFD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
  const ending = randomInt(36 ** 6)
    .toString(36)
    .padStart(6, '0')
  return `${words || 'empresa'}-${ending}`
}
