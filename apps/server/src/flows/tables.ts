import { sql } from 'drizzle-orm'
import { boolean, integer, json, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core'

const orgId = () => uuid('org_id').notNull().default(sql`app.current_org()`)

export const flow = pgTable(
  'flow',
  {
    orgId: orgId(),
    name: text().notNull(),
    id: text().notNull(),
    state: text()
      .$type<'waiting' | 'running' | 'finished' | 'broken'>()
      .notNull()
      .default('waiting'),
    wakes: integer().notNull().default(0),
    wakesGiven: integer('wakes_given').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.name, table.id] })],
)

export const flowStep = pgTable(
  'flow_step',
  {
    orgId: orgId(),
    flow: text().notNull(),
    flowId: text('flow_id').notNull(),
    number: integer().notNull(),
    name: text().notNull(),
    failed: boolean().notNull().default(false),
    result: json(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.flow, table.flowId, table.number] })],
)
