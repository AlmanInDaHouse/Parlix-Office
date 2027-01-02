import type { ActionEffect, DataUsed, EventActor, JsonValue } from '@office/contracts'
import type { ApprovalStatus } from '@office/contracts/api'
import { sql } from 'drizzle-orm'
import { jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import type { AskingRule } from './rules.ts'

const moment = (name: string) => timestamp(name, { withTimezone: true })
type Json = Record<string, JsonValue>

/** What an agent wants to do outside the company, with the approval that it needs, when it needs one. */
export const action = pgTable('action', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: uuid('org_id').notNull().default(sql`app.current_org()`),
  taskId: uuid('task_id').notNull(),
  stepId: uuid('step_id').notNull(),
  agentId: uuid('agent_id').notNull(),
  agentName: text('agent_name').notNull(),
  departmentId: uuid('department_id'),
  tool: text().notNull(),
  effect: text().$type<Exclude<ActionEffect, 'read' | 'internal'>>().notNull(),
  args: jsonb().$type<Json>().notNull(),
  resolved: jsonb().$type<Json>().notNull(),
  contentHash: text('content_hash').notNull(),
  reason: text().notNull(),
  dataUsed: jsonb('data_used').$type<DataUsed[]>().notNull(),
  recipient: text(),
  answering: text(),
  rule: text().$type<AskingRule>(),
  status: text().$type<ApprovalStatus | 'allowed'>().notNull(),
  requestedAt: moment('requested_at').notNull().default(sql`clock_timestamp()`),
  expiresAt: moment('expires_at').notNull().default(sql`clock_timestamp() + interval '7 days'`),
  decidedBy: jsonb('decided_by').$type<EventActor>(),
  decidedAt: moment('decided_at'),
  note: text(),
  supersededBy: uuid('superseded_by'),
  outcome: text().$type<'done' | 'failed'>(),
  detail: text(),
  carriedOutAt: moment('carried_out_at'),
})
export type ActionRow = typeof action.$inferSelect
