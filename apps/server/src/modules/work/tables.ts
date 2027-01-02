import type {
  DataUsed,
  EventActor,
  JsonValue,
  OfficeEventOf,
  OrchestratorPlan,
  Review,
  WorkResult,
} from '@office/contracts'
import type { BudgetStop, Question, TaskParty, TaskStatus } from '@office/contracts/api'
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  integer,
  json,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import type { ToolCall, ToolResult } from '../agents/index.ts'

const orgId = () => uuid('org_id').notNull().default(sql`app.current_org()`)
const moment = (name: string) => timestamp(name, { withTimezone: true })
const now = sql`clock_timestamp()`
const usd = (name: string) => numeric(name, { precision: 12, scale: 6, mode: 'number' })

export const task = pgTable('task', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: orgId(),
  title: text().notNull(),
  request: text().notNull(),
  trusted: boolean().notNull(),
  dataUsed: jsonb('data_used').$type<DataUsed[]>().notNull().default([]),
  origin: text().$type<OfficeEventOf<'task.created'>['data']['origin']>().notNull(),
  requestedBy: jsonb('requested_by').$type<EventActor>().notNull(),
  threadId: uuid('thread_id'),
  parentTaskId: uuid('parent_task_id'),
  takenInStepId: uuid('taken_in_step_id'),
  status: text().$type<TaskStatus>().notNull().default('queued'),
  assignee: jsonb().$type<TaskParty>(),
  budgetUsd: usd('budget_usd').notNull(),
  extraUsd: usd('extra_usd').notNull().default(0),
  result: text(),
  runId: uuid('run_id').notNull(),
  createdAt: moment('created_at').notNull().default(now),
  updatedAt: moment('updated_at').notNull().default(now),
  closedAt: moment('closed_at'),
})
export type TaskRow = typeof task.$inferSelect

export const taskDepartment = pgTable(
  'task_department',
  {
    orgId: orgId(),
    taskId: uuid('task_id').notNull(),
    departmentId: uuid('department_id').notNull(),
    place: bigint({ mode: 'number' }).generatedAlwaysAsIdentity(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.taskId, table.departmentId] })],
)

type StepData = OfficeEventOf<'task.step'>['data']
/** What an agent has done, with the documents that came out of it: code writes them down, not the model. */
export type WorkDone = WorkResult & { documentIds: string[] }
/** What each kind of step leaves behind. */
export type Outcome = OrchestratorPlan | WorkDone | Review | { agentId: string }

export const taskStep = pgTable('task_step', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: orgId(),
  taskId: uuid('task_id').notNull(),
  index: integer().notNull(),
  kind: text().$type<StepData['kind']>().notNull(),
  status: text().$type<StepData['status']>().notNull(),
  title: text().notNull(),
  instruction: text(),
  summary: text(),
  party: jsonb().$type<TaskParty>(),
  agentId: uuid('agent_id'),
  planStepId: uuid('plan_step_id'),
  planPosition: integer('plan_position'),
  mailId: uuid('mail_id'),
  mailPart: text('mail_part').$type<'read' | 'reply'>(),
  reviewsStepId: uuid('reviews_step_id'),
  reviewsAgentId: uuid('reviews_agent_id'),
  turnId: uuid('turn_id'),
  stopped: text().$type<'stuck' | 'budget_stopped'>(),
  budgetStop: jsonb('budget_stop').$type<BudgetStop>(),
  tries: integer().notNull().default(0),
  outcome: jsonb().$type<Outcome>(),
  deadlineAt: moment('deadline_at'),
  late: boolean().notNull().default(false),
  createdAt: moment('created_at').notNull().default(now),
  startedAt: moment('started_at'),
  finishedAt: moment('finished_at'),
})
export type StepRow = typeof taskStep.$inferSelect

export const taskRound = pgTable(
  'task_round',
  {
    orgId: orgId(),
    stepId: uuid('step_id').notNull(),
    number: integer().notNull(),
    said: json().$type<JsonValue[]>().notNull(),
    calls: json().$type<ToolCall[]>().notNull(),
    results: json().$type<ToolResult[]>().notNull(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.stepId, table.number] })],
)

export const question = pgTable('question', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: orgId(),
  taskId: uuid('task_id').notNull(),
  stepId: uuid('step_id').notNull(),
  agentId: uuid('agent_id').notNull(),
  about: text().$type<Question['about']>().notNull(),
  text: text().notNull(),
  suggestions: jsonb().$type<string[]>().notNull().default([]),
  status: text().$type<Question['status']>().notNull().default('pending'),
  askedAt: moment('asked_at').notNull().default(now),
  answerOptionId: text('answer_option_id'),
  answerLabel: text('answer_label'),
  answerText: text('answer_text'),
  answeredBy: jsonb('answered_by').$type<EventActor>(),
  answeredAt: moment('answered_at'),
})
export type QuestionRow = typeof question.$inferSelect
