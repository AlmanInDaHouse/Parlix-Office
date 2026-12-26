import type { EventActor, OfficePlan, PlanSubject } from '@office/contracts'
import { sql } from 'drizzle-orm'
import { integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'

export const floorPlan = pgTable(
  'floor_plan',
  {
    orgId: uuid('org_id').notNull().default(sql`app.current_org()`),
    version: integer().notNull(),
    plan: jsonb().$type<OfficePlan>().notNull(),
    note: text(),
    savedBy: jsonb('saved_by').$type<EventActor>().notNull(),
    savedAt: timestamp('saved_at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.version] })],
)

export const placement = pgTable(
  'placement',
  {
    orgId: uuid('org_id').notNull().default(sql`app.current_org()`),
    subjectType: text('subject_type').$type<PlanSubject['type']>().notNull(),
    subjectId: uuid('subject_id').notNull(),
    planVersion: integer('plan_version').notNull(),
    floorId: text('floor_id').notNull(),
    roomId: text('room_id'),
    objectId: text('object_id').notNull(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.subjectType, table.subjectId] })],
)
