import { sql } from 'drizzle-orm'
import { pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'

export const department = pgTable('department', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: uuid('org_id').notNull().default(sql`app.current_org()`),
  name: text().notNull(),
  color: text().notNull(),
  description: text(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

/** Who runs each department. The server's role only reads it: only the accounts can name a manager. */
export const departmentManager = pgTable(
  'department_manager',
  {
    orgId: uuid('org_id').notNull().default(sql`app.current_org()`),
    departmentId: uuid('department_id').notNull(),
    userId: uuid('user_id').notNull(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.userId, table.departmentId] })],
)

/** What an invitation gives when it is accepted: each row is a department to run or a record. */
export const invitationScope = pgTable('invitation_scope', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: uuid('org_id').notNull().default(sql`app.current_org()`),
  invitationId: uuid('invitation_id').notNull(),
  departmentId: uuid('department_id'),
  personId: uuid('person_id'),
})
