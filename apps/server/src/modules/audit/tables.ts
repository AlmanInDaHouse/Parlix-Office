import type { EventActor, JsonValue } from '@office/contracts'
import type { AuditEntry, AuditTopic } from '@office/contracts/api'
import { sql } from 'drizzle-orm'
import { jsonb, numeric, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

export const auditLog = pgTable('audit_log', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: uuid('org_id').notNull().default(sql`app.current_org()`),
  at: timestamp({ withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  topic: text().$type<AuditTopic>().notNull(),
  actor: jsonb().$type<EventActor>().notNull(),
  action: text().notNull(),
  text: text().notNull(),
  details: jsonb().$type<AuditEntry['details']>().notNull(),
  subject: jsonb().$type<AuditEntry['subject']>().notNull(),
  departmentId: uuid('department_id'),
  taskId: uuid('task_id'),
  data: jsonb().$type<Record<string, JsonValue>>().notNull().default({}),
  costUsd: numeric('cost_usd', { precision: 12, scale: 6 }),
  approvedBy: jsonb('approved_by').$type<EventActor>(),
})
