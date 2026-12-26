import type { AgentPlace, AgentState } from '@office/contracts'
import { sql } from 'drizzle-orm'
import { boolean, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'

export const agent = pgTable('agent', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: uuid('org_id').notNull().default(sql`app.current_org()`),
  name: text().notNull(),
  departmentId: uuid('department_id'),
  orchestrator: boolean().notNull().default(false),
  color: text().notNull(),
  instructions: text().notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const agentState = pgTable(
  'agent_state',
  {
    orgId: uuid('org_id').notNull().default(sql`app.current_org()`),
    agentId: uuid('agent_id').notNull(),
    state: text().$type<AgentState>().notNull().default('idle'),
    place: jsonb().$type<AgentPlace>().notNull().default({ kind: 'desk' }),
    slow: boolean().notNull().default(false),
    halted: boolean().notNull().default(false),
    detail: text(),
    taskId: uuid('task_id'),
    deadlineAt: timestamp('deadline_at', { withTimezone: true }),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
    since: timestamp({ withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.agentId] })],
)
