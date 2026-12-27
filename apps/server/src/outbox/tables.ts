import type { OutgoingStatus } from '@office/contracts/api'
import { sql } from 'drizzle-orm'
import { jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import type { OutgoingMessage } from './message.ts'

export const outbox = pgTable('outbox', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: uuid('org_id').notNull().default(sql`app.current_org()`),
  idempotencyKey: text('idempotency_key').notNull(),
  message: jsonb().$type<OutgoingMessage>().notNull(),
  status: text().$type<OutgoingStatus>().notNull().default('pending'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .default(sql`clock_timestamp()`),
})
