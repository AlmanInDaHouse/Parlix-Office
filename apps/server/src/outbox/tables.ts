import { sql } from 'drizzle-orm'
import { jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import type { OutgoingMessage, OutgoingState } from './message.ts'

export const outbox = pgTable('outbox', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: uuid('org_id').notNull().default(sql`app.current_org()`),
  idempotencyKey: text('idempotency_key').notNull(),
  message: jsonb().$type<OutgoingMessage>().notNull(),
  state: text().$type<OutgoingState>().notNull().default('pending'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .default(sql`clock_timestamp()`),
})
