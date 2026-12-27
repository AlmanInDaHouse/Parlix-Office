import type { OutgoingStatus, Role } from '@office/contracts/api'
import { sql } from 'drizzle-orm'
import { boolean, integer, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import type { OutgoingMessage } from '../outbox/message.ts'

/**
 * The tables of Better Auth and its organization plugin. It finds each one by the name it has in
 * `accountsSchema` and each column by its property, so those names are not ours to choose.
 */
const auth = pgSchema('auth')

const moment = (name: string) => timestamp(name, { withTimezone: true })

export const user = auth.table('user', {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  email: text().notNull(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text(),
  createdAt: moment('created_at').notNull().defaultNow(),
  updatedAt: moment('updated_at').notNull().defaultNow(),
})

export const session = auth.table('session', {
  id: uuid().primaryKey().defaultRandom(),
  token: text().notNull(),
  userId: uuid('user_id').notNull(),
  activeOrganizationId: uuid('active_organization_id'),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  expiresAt: moment('expires_at').notNull(),
  createdAt: moment('created_at').notNull().defaultNow(),
  updatedAt: moment('updated_at').notNull().defaultNow(),
})

export const account = auth.table('account', {
  id: uuid().primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  providerId: text('provider_id').notNull(),
  accountId: text('account_id').notNull(),
  password: text(),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: moment('access_token_expires_at'),
  refreshTokenExpiresAt: moment('refresh_token_expires_at'),
  scope: text(),
  createdAt: moment('created_at').notNull().defaultNow(),
  updatedAt: moment('updated_at').notNull().defaultNow(),
})

export const verification = auth.table('verification', {
  id: uuid().primaryKey().defaultRandom(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: moment('expires_at').notNull(),
  createdAt: moment('created_at').notNull().defaultNow(),
  updatedAt: moment('updated_at').notNull().defaultNow(),
})

export const organization = auth.table('organization', {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  slug: text().notNull(),
  logo: text(),
  metadata: text(),
  createdAt: moment('created_at').notNull().defaultNow(),
})

export const member = auth.table('member', {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  userId: uuid('user_id').notNull(),
  role: text().$type<Role>().notNull(),
  createdAt: moment('created_at').notNull().defaultNow(),
})

export const invitation = auth.table('invitation', {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  email: text().notNull(),
  role: text().$type<Exclude<Role, 'owner'>>().notNull(),
  /** `canceled`, with one l, is how the plugin spells it. An expired one is still `pending`. */
  status: text()
    .$type<'pending' | 'accepted' | 'rejected' | 'canceled'>()
    .notNull()
    .default('pending'),
  inviterId: uuid('inviter_id').notNull(),
  expiresAt: moment('expires_at').notNull(),
  createdAt: moment('created_at').notNull().defaultNow(),
})

/** For how long a link is good. After that nobody sends its mail, and nothing is kept of either. */
export const LINK_LASTS = sql`interval '1 hour'`

/** Ours, not Better Auth's: what whoever opens a mail chooses a password with. See links.ts. */
export const accountLink = auth.table('account_link', {
  tokenHash: text('token_hash').primaryKey(),
  email: text().notNull(),
  next: text(),
  expiresAt: moment('expires_at').notNull(),
})

/** Ours too: how many times someone has knocked on a door lately. See limits.ts. */
export const attempt = auth.table('attempt', {
  key: text().primaryKey(),
  count: integer().notNull(),
  expiresAt: moment('expires_at').notNull(),
})

/** Ours too: the mail of an account that does not have a company yet. */
export const accountOutbox = auth.table('outbox', {
  id: uuid().primaryKey().defaultRandom(),
  idempotencyKey: text('idempotency_key').notNull(),
  message: jsonb().$type<OutgoingMessage>().notNull(),
  status: text().$type<OutgoingStatus>().notNull().default('pending'),
  createdAt: moment('created_at').notNull().defaultNow(),
  attempts: integer().notNull().default(0),
  detail: text(),
  notBefore: moment('not_before'),
  attemptedAt: moment('attempted_at'),
  sentAt: moment('sent_at'),
})

export const accountsSchema = {
  user,
  session,
  account,
  verification,
  organization,
  member,
  invitation,
}
