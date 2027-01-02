import type { OutgoingStatus } from '@office/contracts/api'
import { sql } from 'drizzle-orm'
import { boolean, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import type { OutgoingMessage } from './message.ts'

const moment = (name: string) => timestamp(name, { withTimezone: true })

export const outbox = pgTable('outbox', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: uuid('org_id').notNull().default(sql`app.current_org()`),
  idempotencyKey: text('idempotency_key').notNull(),
  message: jsonb().$type<OutgoingMessage>().notNull(),
  status: text().$type<OutgoingStatus>().notNull().default('pending'),
  createdAt: moment('created_at').notNull().default(sql`clock_timestamp()`),
  actionId: uuid('action_id'),
  attempts: integer().notNull().default(0),
  detail: text(),
  notBefore: moment('not_before'),
  attemptedAt: moment('attempted_at'),
  sentAt: moment('sent_at'),
  unwanted: boolean().notNull().default(false),
  insisted: boolean().notNull().default(false),
})
