import * as z from 'zod'
import { Id, IsoDateTime, MailAddress } from './common.ts'

export const HANDOFF_SCHEMA = 'handoff/1'

export const HandoffAttachment = z.strictObject({
  kind: z.enum(['mail', 'document', 'offer']),
  id: Id,
  label: z.string().min(1).max(200),
})
export type HandoffAttachment = z.infer<typeof HandoffAttachment>

export const Handoff = z.strictObject({
  schema: z.literal(HANDOFF_SCHEMA),
  summary: z.string().min(1).max(2000),
  /** What is still missing. An empty list says that nothing is, and that is a claim too. */
  missing: z.array(z.string().min(1).max(300)).max(20),
  client: z
    .strictObject({
      name: z.string().min(1).max(160),
      company: z.string().max(160).nullable(),
      email: MailAddress.nullable(),
      phone: z.string().max(40).nullable(),
    })
    .nullable(),
  attachments: z.array(HandoffAttachment).max(30),
  chosen: z.strictObject({
    personId: Id,
    responsibilityId: Id,
    /** The only admissible reason (R18): never performance, workload or behaviour. */
    basis: z.literal('declared_responsibility'),
    explanation: z.string().min(1).max(500),
  }),
  dueAt: IsoDateTime,
})
export type Handoff = z.infer<typeof Handoff>
