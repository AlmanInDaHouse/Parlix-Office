import * as z from 'zod'
import { Id, IsoDateTime, JsonValue, Usd } from '../common.ts'
import { EventActor } from '../office-event.ts'
import { endpoint } from './endpoint.ts'

/** R25. Rows are only ever added: the database refuses updates and deletes. */
export const AuditEntry = z.strictObject({
  id: Id,
  at: IsoDateTime,
  actor: EventActor,
  /** Verb in dotted form: `plan.saved`, `person.updated`, `mail.sent`. */
  action: z.string(),
  subject: z.strictObject({ type: z.string(), id: Id.nullable(), label: z.string() }),
  /** Whose department it concerns. Managers only see the entries of theirs. */
  departmentId: Id.nullable(),
  taskId: Id.nullable(),
  data: z.record(z.string(), JsonValue),
  costUsd: Usd.nullable(),
  approvedBy: EventActor.nullable(),
})
export type AuditEntry = z.infer<typeof AuditEntry>

export const auditEndpoints = {
  listAudit: endpoint({
    method: 'get',
    path: '/api/audit',
    summary: 'Registro de auditoría, de lo más reciente a lo más antiguo',
    query: z.strictObject({
      cursor: z.string().max(200).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
      action: z.string().max(80).optional(),
      departmentId: Id.optional(),
      /** Everything that happened in a task, or to an approval, a document, an agent… */
      taskId: Id.optional(),
      subjectId: Id.optional(),
      /** Only agents: what one particular person did cannot be asked for (section 12). */
      agentId: Id.optional(),
    }),
    response: z.strictObject({ entries: z.array(AuditEntry), nextCursor: z.string().nullable() }),
  }),
}
