import * as z from 'zod'
import { Id, IsoDateTime } from '../common.ts'
import { endpoint } from './endpoint.ts'

export const MailParty = z.strictObject({ name: z.string().nullable(), email: z.email() })
export type MailParty = z.infer<typeof MailParty>

/** `doubtful`: the process died while sending and nobody can tell. A person decides (ADR 003). */
export const OutgoingStatus = z.enum(['pending', 'sending', 'sent', 'failed', 'doubtful'])
export type OutgoingStatus = z.infer<typeof OutgoingStatus>

const message = {
  id: Id,
  subject: z.string(),
  text: z.string(),
  at: IsoDateTime,
}

export const MailMessage = z.discriminatedUnion('direction', [
  z.strictObject({
    ...message,
    direction: z.literal('in'),
    from: MailParty,
    /** Files that came with it. They are named, never opened. */
    attachments: z.array(z.strictObject({ name: z.string(), bytes: z.int().min(0) })),
    /** What a person should know before reading: «Intenta dar órdenes al agente». */
    warnings: z.array(z.string()),
  }),
  z.strictObject({
    ...message,
    direction: z.literal('out'),
    to: MailParty,
    /** Who wrote it. Always an agent: people answer with their own mail. */
    agent: z.strictObject({ id: Id, name: z.string() }),
    /** Null when the agent is allowed to answer on its own. */
    approvalId: Id.nullable(),
    outgoingId: Id,
    status: OutgoingStatus,
  }),
])
export type MailMessage = z.infer<typeof MailMessage>

export const MailThreadCard = z.strictObject({
  id: Id,
  subject: z.string(),
  client: MailParty,
  /** Null while the orchestrator has not decided whose it is. */
  departmentId: Id.nullable(),
  /** The last task it gave rise to. */
  taskId: Id.nullable(),
  messageCount: z.int().min(1),
  lastMessageAt: IsoDateTime,
  waitingFor: z.enum(['agent', 'approval', 'person', 'client', 'nobody']),
})
export type MailThreadCard = z.infer<typeof MailThreadCard>

/** Everything that leaves: answers to clients, invitations and account messages. */
export const OutgoingMail = z.strictObject({
  id: Id,
  to: z.string(),
  subject: z.string(),
  status: OutgoingStatus,
  attempts: z.int().min(0),
  /** Why it failed or why it is doubtful, for people. */
  detail: z.string().nullable(),
  threadId: Id.nullable(),
  createdAt: IsoDateTime,
  sentAt: IsoDateTime.nullable(),
})
export type OutgoingMail = z.infer<typeof OutgoingMail>

const page = {
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
}

export const commsEndpoints = {
  listMailThreads: endpoint({
    method: 'get',
    path: '/api/mail/threads',
    summary: 'Hilos de correo con clientes, del más reciente al más antiguo',
    query: z.strictObject({ ...page, departmentId: Id.optional() }),
    response: z.strictObject({
      threads: z.array(MailThreadCard),
      nextCursor: z.string().nullable(),
    }),
  }),
  getMailThread: endpoint({
    method: 'get',
    path: '/api/mail/threads/{threadId}',
    summary: 'Un hilo con sus mensajes, del más antiguo al más reciente',
    params: z.strictObject({ threadId: Id }),
    response: z.strictObject({ thread: MailThreadCard, messages: z.array(MailMessage) }),
  }),
  listOutgoing: endpoint({
    method: 'get',
    path: '/api/outbox',
    summary: 'Bandeja de salida',
    query: z.strictObject({ ...page, status: OutgoingStatus.optional() }),
    response: z.strictObject({ mails: z.array(OutgoingMail), nextCursor: z.string().nullable() }),
  }),
  resolveOutgoing: endpoint({
    method: 'post',
    path: '/api/outbox/{outgoingId}/resolve',
    summary: 'Decide qué pasó con un envío dudoso o fallido',
    params: z.strictObject({ outgoingId: Id }),
    /** `sent`: it did arrive. `retry`: it did not, send it again. `discard`: leave it unsent. */
    body: z.strictObject({ outcome: z.enum(['sent', 'retry', 'discard']) }),
    response: OutgoingMail,
  }),
}
