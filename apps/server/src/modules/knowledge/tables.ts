import type { DataUsed, EventActor } from '@office/contracts'
import type { DocumentCard, DocumentFormat } from '@office/contracts/api'
import { sql } from 'drizzle-orm'
import {
  boolean,
  customType,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'

const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' })

export const document = pgTable('document', {
  id: uuid().primaryKey().defaultRandom(),
  orgId: uuid('org_id').notNull().default(sql`app.current_org()`),
  departmentId: uuid('department_id'),
  kind: text().$type<DocumentCard['kind']>().notNull(),
  title: text().notNull(),
  format: text().$type<DocumentFormat>().notNull(),
  sensitivity: text().$type<DataUsed['sensitivity']>().notNull(),
  trusted: boolean().notNull(),
  fileId: uuid('file_id').notNull(),
  characters: integer().notNull(),
  titleSearch: tsvector('title_search').notNull(),
  createdBy: jsonb('created_by').$type<EventActor>().notNull(),
  taskId: uuid('task_id'),
  sourceIds: uuid('source_ids').array().notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const documentPassage = pgTable(
  'document_passage',
  {
    orgId: uuid('org_id').notNull().default(sql`app.current_org()`),
    documentId: uuid('document_id').notNull(),
    position: integer().notNull(),
    part: integer().notNull(),
    context: text().notNull(),
    text: text().notNull(),
    search: tsvector().notNull(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.documentId, table.position] })],
)
