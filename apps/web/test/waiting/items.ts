import { Approval, type Halt, type Session, WaitingItem } from '@office/contracts/api'
import { session, snapshot, who } from '../brisa-norte.tsx'
import { ALL } from '../work/tasks.ts'

/** What waits for somebody and what an agent asks permission for, as the server tells it. */
const AT = '2027-01-01T09:00:00Z'
export const idOf = (department: string) => {
  const found = snapshot.departments.find(({ name }) => name === department)?.departmentId
  if (!found) throw new Error(`En Brisa Norte no hay ningún departamento «${department}»`)
  return found
}
/** The one of «Atención al cliente». */
export const CARE = idOf('Atención al cliente')
export const SALES = idOf('Marketing y ventas')
export const ASKS = who('de atención')

export const waiting = (change: Partial<WaitingItem> = {}): WaitingItem =>
  WaitingItem.parse({
    kind: 'approval',
    id: 'a-1',
    title: 'Responder a un cliente',
    detail: 'Lo pide «Agente de atención».',
    taskId: 't-1',
    desk: { type: 'agent', id: ASKS },
    since: AT,
    dueAt: '2027-01-02T09:00:00Z',
    ...change,
  })

export const asked = (change: Partial<WaitingItem> = {}) =>
  waiting({
    kind: 'question',
    id: 'q-1',
    title: '¿De quién es?',
    detail: 'Plantas de la entrada',
    taskId: 't-2',
    desk: { type: 'agent', id: who('Orquestador') },
    dueAt: null,
    ...change,
  })

export const MAIL = {
  from: 'hola@brisanorte.example',
  to: 'marina@clinicasol.example',
  subject: 'Re: Aire en la consulta',
  notice: 'Te escribe un asistente de IA de Brisa Norte.',
  signature: 'Brisa Norte',
}
export const BODY = 'Hola, Marina:\n\nPasamos el martes a las diez.'

type Change = Partial<Omit<Approval, 'action'>> & { action?: Partial<Approval['action']> }
export const approval = ({ action, ...change }: Change = {}): Approval => {
  const isDecided = change.decided != null
  return Approval.parse({
    id: 'a-1',
    status: 'pending',
    agentId: ASKS,
    agentName: 'Agente de atención',
    departmentId: CARE,
    taskId: 't-1',
    taskTitle: 'Contestar a Clínica Sol',
    contentHash: 'a'.repeat(64),
    rule: 'new_recipient',
    ruleText: 'Es la primera vez que un agente se dirige a este destinatario.',
    requestedAt: isDecided ? null : AT,
    expiresAt: isDecided ? null : '2027-01-02T09:00:00Z',
    decided: null,
    outcome: null,
    supersededBy: null,
    ...change,
    action: {
      schema: 'action/1',
      tool: 'mail.reply',
      args: { threadId: 'h-1', body: BODY },
      resolved: MAIL,
      effect: 'external',
      reason: 'Pregunta cuándo vamos y el martes hay hueco.',
      dataUsed: [
        {
          kind: 'document',
          id: 'd-1',
          label: 'Horario de visitas',
          sensitivity: 'internal',
          trusted: true,
        },
      ],
      ...action,
    },
  })
}

export const halt = (change: Partial<Halt> = {}): Halt => ({
  scope: { type: 'organization' },
  level: 'organization',
  by: { type: 'user', id: 'u-9', label: 'Nuria Campos' },
  reason: null,
  at: AT,
  agentIds: snapshot.agents.map(({ agentId }) => agentId),
  ...change,
})

/** Whoever runs the company: on top of the work, what this is about. */
export const BOSS: Session = {
  ...session,
  grants: [
    ...ALL,
    ...(['approvals.decide', 'agents.halt', 'audit.read'] as const).map((permission) => ({
      permission,
      departmentIds: null,
    })),
  ],
}
