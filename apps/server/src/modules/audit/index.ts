import type { EventActor, JsonValue } from '@office/contracts'
import type { AuditEntry, AuditTopic } from '@office/contracts/api'
import type { OrgTx } from '../../db/index.ts'
import { auditLog } from './tables.ts'

export { auditRoutes } from './routes.ts'
export { changesIn, enumerated, fromTo, quoted } from './words.ts'

/**
 * What stays written of something that has been done. `text` and `details` are what people read, always:
 * they are written here, with the names of right now, because later nobody could.
 *
 *   text: 'ha quitado el acceso a Nuria Campos'          after the name of whoever did it
 *   details: [{ label: 'Papel', value: 'de empleada a responsable' }]
 *
 * No identifiers in them, nor words for machines: those go in `data`, which never leaves the server. And
 * what somebody has written about a person, in neither of the two.
 */
export interface AuditRecord {
  topic: AuditTopic
  actor: EventActor
  /** Dotted verb: `plan.saved`, `person.updated`. */
  action: string
  text: string
  details: AuditEntry['details']
  subject: AuditEntry['subject']
  /** The department it concerns, so that its manager can see it. */
  departmentId?: string | null
  /** The task it was done for, when there is one. */
  taskId?: string | null
  data?: Record<string, JsonValue>
  costUsd?: number
  approvedBy?: EventActor
}

/** Goes in the same transaction as the action, so nothing happens without leaving a trace. */
export async function writeAudit(tx: OrgTx, record: AuditRecord) {
  await tx.insert(auditLog).values({
    topic: record.topic,
    actor: record.actor,
    action: record.action,
    text: record.text,
    details: record.details,
    subject: record.subject,
    departmentId: record.departmentId ?? null,
    taskId: record.taskId ?? null,
    data: record.data ?? {},
    costUsd: record.costUsd === undefined ? null : record.costUsd.toFixed(6),
    approvedBy: record.approvedBy ?? null,
  })
}
