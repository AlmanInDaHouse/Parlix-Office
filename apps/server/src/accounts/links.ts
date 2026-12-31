import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { hashPassword } from 'better-auth/crypto'
import { and, eq, gt, inArray, sql } from 'drizzle-orm'
import type { Accounts } from '../db/accounts.ts'
import { ApiFailure } from '../http/failure.ts'
import { enqueueAccountMail } from '../outbox/index.ts'
import { anotherPasswordMail, newAccountMail } from './mails.ts'
import { account, accountLink, LINK_LASTS, session, user } from './tables.ts'

/** Whoever reads the table cannot use a link, and it is too long to be guessed from here. */
const hashOf = (token: string) => createHash('sha256').update(token).digest('base64url')

/** The same for one that is used, too old or made up: whoever holds it has to ask for another. */
const notValid = () =>
  new ApiFailure('not_found', 'Este enlace ya no vale. Pide otro y abre el último que te llegue.')

/**
 * Writes the mail with the link. It does the same work whether the address has an account or not, so
 * neither the answer nor what it takes tells one from the other.
 */
export async function sendAccountLink(
  { db }: Pick<Accounts, 'db'>,
  webOrigin: string,
  { email, next }: { email: string; next: string | null },
): Promise<void> {
  const token = randomBytes(32).toString('base64url')
  const tokenHash = hashOf(token)
  // After the `#` it stays in the browser: it reaches no server and no log on the way to our page.
  const url = `${webOrigin}/cuenta#${token}`
  await db.transaction(async (tx) => {
    await tx
      .insert(accountLink)
      .values({ tokenHash, email, next, expiresAt: sql`now() + ${LINK_LASTS}` })
    const known = await tx.select({ id: user.id }).from(user).where(eq(user.email, email))
    const mail = known.length > 0 ? anotherPasswordMail(email, url) : newAccountMail(email, url)
    await enqueueAccountMail(tx, `account-link:${tokenHash}`, mail)
  })
}

/** Whose link it is, and their name when there is already an account. Looking does not use it up. */
export async function openAccountLink({ db }: Pick<Accounts, 'db'>, token: string) {
  const [link] = await db
    .select({ email: accountLink.email, name: user.name })
    .from(accountLink)
    .leftJoin(user, eq(user.email, accountLink.email))
    .where(and(eq(accountLink.tokenHash, hashOf(token)), gt(accountLink.expiresAt, sql`now()`)))
  if (!link) throw notValid()
  return link
}

/**
 * Uses the link up, with the others of its address, and leaves the account with this password: a new
 * one, already confirmed, or the one there was, without the sessions it had open. All of it or nothing.
 */
export async function choosePassword(
  { db }: Pick<Accounts, 'db'>,
  { token, name, password }: { token: string; name: string | null; password: string },
): Promise<{ email: string; next: string | null }> {
  const { email } = await openAccountLink({ db }, token)
  const hash = await hashPassword(password)
  return db.transaction(async (tx) => {
    // All of the address and always in the same order. Two used at once wait here for one another, and
    // the second finds nothing left.
    const links = await tx
      .select()
      .from(accountLink)
      .where(eq(accountLink.email, email))
      .orderBy(accountLink.tokenHash)
      .for('update')
    const link = links.find(({ tokenHash }) => tokenHash === hashOf(token))
    if (!link) throw notValid()
    await tx.delete(accountLink).where(eq(accountLink.email, email))

    const userId = (await confirmAccount(tx, email)) ?? (await createAccount(tx, email, name))
    await tx
      .insert(account)
      .values({ userId, providerId: 'credential', accountId: userId, password: hash })
      .onConflictDoUpdate({
        target: [account.providerId, account.accountId],
        set: { password: hash, updatedAt: sql`now()` },
      })
    // After the password, never before: whoever signs in looks at it once their session is open, so
    // either they see the new one or this finds their session.
    await tx.delete(session).where(eq(session.userId, userId))
    return { email, next: link.next }
  })
}

/**
 * What is kept of the password of an address, which is another each time one is chosen. When somebody
 * is choosing it right now, it waits and answers with the new one.
 */
export async function passwordHashOf({ db }: Pick<Accounts, 'db'>, email: string) {
  const owner = db.select({ id: user.id }).from(user).where(eq(user.email, email))
  const [row] = await db
    .select({ hash: account.password })
    .from(account)
    .where(and(inArray(account.userId, owner), eq(account.providerId, 'credential')))
    .for('share')
  return row?.hash ?? null
}

type Transaction = Parameters<Parameters<Accounts['db']['transaction']>[0]>[0]

/** The account of an address, when there is one. Somebody has just opened a mail there. */
async function confirmAccount(tx: Transaction, email: string) {
  const confirmed = { emailVerified: true, updatedAt: sql`now()` }
  const [known] = await tx.update(user).set(confirmed).where(eq(user.email, email)).returning()
  return known?.id
}

async function createAccount(tx: Transaction, email: string, name: string | null) {
  if (name === null) {
    const missing = { path: ['name'], message: 'Falta este dato.' }
    throw new ApiFailure('invalid', 'Hay datos que no son válidos.', [missing])
  }
  const id = randomUUID()
  await tx.insert(user).values({ id, name, email, emailVerified: true })
  return id
}
