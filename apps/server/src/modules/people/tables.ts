import type { Avatar } from '@office/contracts'
import type { ContactChannel, Schedule } from '@office/contracts/api'
import { sql } from 'drizzle-orm'
import { jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'

export const person = pgTable('person', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: uuid('org_id').notNull().default(sql`app.current_org()`),
  name: text().notNull(),
  jobTitle: text('job_title'),
  departmentId: uuid('department_id'),
  schedule: jsonb().$type<Schedule>(),
  channel: jsonb().$type<ContactChannel>(),
  avatar: jsonb().$type<Avatar>().notNull(),
  userId: uuid('user_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const responsibility = pgTable('responsibility', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: uuid('org_id').notNull().default(sql`app.current_org()`),
  name: text().notNull(),
  description: text(),
  departmentId: uuid('department_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const personResponsibility = pgTable(
  'person_responsibility',
  {
    orgId: uuid('org_id').notNull().default(sql`app.current_org()`),
    personId: uuid('person_id').notNull(),
    responsibilityId: uuid('responsibility_id').notNull(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.personId, table.responsibilityId] })],
)

/** What of a record had to do with what an agent was looking for. */
export type FoundBy = 'responsibility' | 'job_title' | 'name' | 'department'

/** Each time that an agent has been given a record. Only its owner reads it. */
export const personLookup = pgTable('person_lookup', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: uuid('org_id').notNull().default(sql`app.current_org()`),
  personId: uuid('person_id').notNull(),
  agentId: uuid('agent_id').notNull(),
  agentName: text('agent_name').notNull(),
  taskId: uuid('task_id'),
  foundBy: text('found_by').$type<FoundBy>().notNull(),
  at: timestamp({ withTimezone: true }).notNull().default(sql`clock_timestamp()`),
})
