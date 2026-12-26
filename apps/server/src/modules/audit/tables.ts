import { sql } from 'drizzle-orm'
import { jsonb, numeric, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

export const auditLog = pgTable('audit_log', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: uuid('org_id').notNull().default(sql`app.current_org()`),
  at: timestamp({ withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  actor: jsonb().notNull(),
  action: text().notNull(),
  subject: jsonb().notNull(),
  departmentId: uuid('department_id'),
  data: jsonb().notNull().default({}),
  costUsd: numeric('cost_usd', { precision: 12, scale: 6 }),
  approvedBy: jsonb('approved_by'),
})
