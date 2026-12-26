import type { EventActor, JsonValue } from '@office/contracts'
import type { OrgTx } from '../../db/index.ts'
import { auditLog } from './tables.ts'

export interface AuditRecord {
  actor: EventActor
  /** Dotted verb: `plan.saved`, `person.updated`. */
  action: string
  subject: { type: string; id: string | null; label: string }
  /** The department it concerns, so that its manager can see it. */
  departmentId?: string | null
  data?: Record<string, JsonValue>
  costUsd?: number
  approvedBy?: EventActor
}

/** Goes in the same transaction as the action, so nothing happens without leaving a trace. */
export async function writeAudit(tx: OrgTx, record: AuditRecord) {
  await tx.insert(auditLog).values({
    actor: record.actor,
    action: record.action,
    subject: record.subject,
    departmentId: record.departmentId ?? null,
    data: record.data ?? {},
    costUsd: record.costUsd === undefined ? null : record.costUsd.toFixed(6),
    approvedBy: record.approvedBy ?? null,
  })
}
