import type {
  AgentPlace,
  AgentState,
  Autonomy,
  ContextPart,
  DataUsed,
  EventActor,
  ToolName,
} from '@office/contracts'
import type { Halt } from '@office/contracts/api'
import { sql } from 'drizzle-orm'
import {
  boolean,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'

const orgId = () => uuid('org_id').notNull().default(sql`app.current_org()`)
const moment = (name: string) => timestamp(name, { withTimezone: true })
const usd = (name: string) => numeric(name, { precision: 12, scale: 6, mode: 'number' })

export const agent = pgTable('agent', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: orgId(),
  name: text().notNull(),
  departmentId: uuid('department_id'),
  orchestrator: boolean().notNull().default(false),
  color: text().notNull(),
  instructions: text().notNull().default(''),
  autonomy: text().$type<Autonomy>(),
  perTaskUsd: usd('per_task_usd'),
  perDayUsd: usd('per_day_usd'),
  createdAt: moment('created_at').notNull().defaultNow(),
  updatedAt: moment('updated_at').notNull().defaultNow(),
})

export const agentState = pgTable(
  'agent_state',
  {
    orgId: orgId(),
    agentId: uuid('agent_id').notNull(),
    state: text().$type<AgentState>().notNull().default('idle'),
    place: jsonb().$type<AgentPlace>().notNull().default({ kind: 'desk' }),
    slow: boolean().notNull().default(false),
    halted: boolean().notNull().default(false),
    detail: text(),
    taskId: uuid('task_id'),
    deadlineAt: moment('deadline_at'),
    heartbeatAt: moment('heartbeat_at'),
    since: moment('since').notNull().default(sql`clock_timestamp()`),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.agentId] })],
)

export const agentGrant = pgTable(
  'agent_grant',
  {
    orgId: orgId(),
    agentId: uuid('agent_id').notNull(),
    tool: text().$type<ToolName>().notNull(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.agentId, table.tool] })],
)

export const policy = pgTable('policy', {
  orgId: orgId(),
  departmentId: uuid('department_id'),
  autonomy: text().$type<Autonomy>(),
  ceiling: text().$type<Autonomy>(),
  perTaskUsd: usd('per_task_usd'),
  perDayUsd: usd('per_day_usd'),
  forbiddenTools: text('forbidden_tools').array().$type<ToolName[]>().notNull().default([]),
})

export const halt = pgTable('halt', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: orgId(),
  departmentId: uuid('department_id'),
  agentId: uuid('agent_id'),
  level: text().$type<Halt['level']>().notNull(),
  haltedBy: jsonb('halted_by').$type<EventActor>().notNull(),
  reason: text(),
  haltedAt: moment('halted_at').notNull().defaultNow(),
})

/** There is no column for people, and there never will be (section 12). */
export const usage = pgTable('usage', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: orgId(),
  agentId: uuid('agent_id').notNull(),
  departmentId: uuid('department_id'),
  taskId: uuid('task_id'),
  budgetTaskId: uuid('budget_task_id'),
  stepId: uuid('step_id'),
  model: text().notNull(),
  usd: usd('usd').notNull(),
  settled: boolean().notNull().default(false),
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  at: moment('at').notNull(),
})

export const stepContext = pgTable(
  'step_context',
  {
    orgId: orgId(),
    stepId: uuid('step_id').notNull(),
    agentId: uuid('agent_id').notNull(),
    agentName: text('agent_name').notNull(),
    model: text().notNull(),
    tools: text().array().notNull(),
    createdAt: moment('created_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.stepId] })],
)

export const stepContextPart = pgTable(
  'step_context_part',
  {
    orgId: orgId(),
    stepId: uuid('step_id').notNull(),
    position: integer().notNull(),
    part: jsonb().$type<ContextPart>().notNull(),
    dataUsed: jsonb('data_used').$type<DataUsed[]>().notNull(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.stepId, table.position] })],
)
