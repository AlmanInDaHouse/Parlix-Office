import type { MailReading } from '@office/contracts'
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'

const orgId = () => uuid('org_id').notNull().default(sql`app.current_org()`)
const moment = (name: string) => timestamp(name, { withTimezone: true })
const now = sql`clock_timestamp()`

export const mailbox = pgTable('mailbox', {
  orgId: orgId().primaryKey(),
  address: text().notNull(),
  agentId: uuid('agent_id').notNull(),
  departmentId: uuid('department_id'),
  since: moment('since').notNull().default(now),
})
export type MailboxRow = typeof mailbox.$inferSelect

export const mailThread = pgTable('mail_thread', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: orgId(),
  clientEmail: text('client_email').notNull(),
  clientName: text('client_name'),
  subject: text().notNull(),
  createdAt: moment('created_at').notNull().default(now),
  countedFrom: moment('counted_from'),
})
export type ThreadRow = typeof mailThread.$inferSelect

export const mailThreadDepartment = pgTable(
  'mail_thread_department',
  {
    orgId: orgId(),
    threadId: uuid('thread_id').notNull(),
    departmentId: uuid('department_id').notNull(),
    place: bigint({ mode: 'number' }).generatedAlwaysAsIdentity(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.threadId, table.departmentId] })],
)

export const mailMessage = pgTable('mail_message', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: orgId(),
  threadId: uuid('thread_id').notNull(),
  direction: text().$type<'in' | 'out'>().notNull(),
  messageId: text('message_id').notNull(),
  at: moment('at').notNull().default(now),
  subject: text().notNull(),
  text: text().notNull(),
  fromEmail: text('from_email'),
  fromName: text('from_name'),
  attachments: jsonb().$type<{ name: string; bytes: number }[]>().notNull().default([]),
  warnings: jsonb().$type<string[]>().notNull().default([]),
  unanswered: text(),
  problem: text(),
  reading: jsonb().$type<MailReading>(),
  agentId: uuid('agent_id'),
  agentName: text('agent_name'),
  actionId: uuid('action_id'),
  byItself: boolean('by_itself'),
  outboxId: uuid('outbox_id'),
  taskId: uuid('task_id'),
})
export type MessageRow = typeof mailMessage.$inferSelect

export const mailWaiting = pgTable(
  'mail_waiting',
  { orgId: orgId(), outboxId: uuid('outbox_id').notNull(), why: text().notNull() },
  (table) => [primaryKey({ columns: [table.orgId, table.outboxId] })],
)
