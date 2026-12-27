import * as z from 'zod'
import { Id, IsoDateTime, Usd } from '../common.ts'
import { EventActor } from '../office-event.ts'
import { endpoint } from './endpoint.ts'

/** What an entry is about. There is no way to ask for what one particular person did (section 12). */
export const AuditTopic = z.enum([
  /** Accounts, roles and invitations. */
  'access',
  /** Departments, responsibilities and records. */
  'people',
  'office',
  /** Agents, their limits and their stops. */
  'agents',
  'documents',
  /** Tasks, approvals and handoffs. */
  'work',
  'mail',
  'devices',
])
export type AuditTopic = z.infer<typeof AuditTopic>

/**
 * R25. Rows are only ever added: the database refuses updates and deletes. The words are written when it
 * happens, with the names that everything had then, and stay as they were.
 */
export const AuditEntry = z.strictObject({
  id: Id,
  at: IsoDateTime,
  topic: AuditTopic,
  actor: EventActor,
  /** What they did, to be read after their name: «ha quitado el acceso a Nuria Campos». */
  text: z.string(),
  /** With what: «Papel», «de empleada a responsable». Without identifiers or words for machines. */
  details: z.array(z.strictObject({ label: z.string(), value: z.string() })),
  /** What they did it to, for whoever wants to go and see it, if it is still there. */
  subject: z.strictObject({ type: z.string(), id: Id.nullable(), label: z.string() }),
  /** Whose department it concerns. Managers only see the entries of theirs. */
  departmentId: Id.nullable(),
  taskId: Id.nullable(),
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
      topic: AuditTopic.optional(),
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
