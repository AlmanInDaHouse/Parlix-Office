import { sql } from 'drizzle-orm'
import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

export const department = pgTable('department', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: uuid('org_id').notNull().default(sql`app.current_org()`),
  name: text().notNull(),
  color: text().notNull(),
  description: text(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})
