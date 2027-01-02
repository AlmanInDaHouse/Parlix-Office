import {
  Question,
  type Session,
  StepContext,
  TaskCard,
  TaskDetail,
  TaskStep,
} from '@office/contracts/api'
import { session, who } from '../brisa-norte.tsx'

/**
 * Tasks as the server tells them. Whatever is made here goes through its contract, so that no test gets by
 * with something that could never come.
 */
const AT = '2027-01-01T09:00:00Z'
export const MARTA = { type: 'user', id: session.user.id, label: session.user.name } as const
export const SOMEBODY = { type: 'user', id: 'u-9', label: 'Nuria Campos' } as const
export const ORCHESTRATOR = {
  type: 'agent',
  id: who('Orquestador'),
  label: 'Orquestador',
} as const
export const MARKETING = {
  type: 'agent',
  id: who('de marketing'),
  label: 'Agente de marketing',
} as const

export const card = (change: Partial<TaskCard> = {}): TaskCard =>
  TaskCard.parse({
    id: 't-1',
    title: 'Oferta para 90 m²',
    status: 'working',
    origin: 'person',
    requestedBy: MARTA,
    parentTaskId: null,
    assignee: ORCHESTRATOR,
    departmentIds: [],
    createdAt: AT,
    updatedAt: AT,
    closedAt: null,
    ...change,
  })

let steps = 0
export const step = (change: Partial<TaskStep> = {}): TaskStep => {
  const index = change.index ?? steps++
  return TaskStep.parse({
    id: `s-${index}`,
    index,
    kind: 'work',
    status: 'done',
    title: 'Preparar la oferta',
    summary: null,
    by: MARKETING,
    costUsd: 0,
    startedAt: AT,
    finishedAt: change.status === 'started' || change.status === 'waiting' ? null : AT,
    hasContext: false,
    ...change,
  })
}

export const question = (change: Partial<Question> = {}): Question =>
  Question.parse({
    id: 'q-1',
    taskId: 't-1',
    agentId: ORCHESTRATOR.id,
    about: 'responsibility',
    text: 'No sé qué departamento lleva esto. ¿De quién es?',
    options: [
      { id: 'r-1', label: 'Cierre de ventas', detail: 'Marketing y ventas · Firmar.' },
      { id: 'r-2', label: 'Facturas y cobros', detail: 'Dirección · Emitir facturas.' },
    ],
    status: 'pending',
    askedAt: AT,
    answer: null,
    ...change,
  })

export const detail = ({
  task,
  ...change
}: Partial<Omit<TaskDetail, 'task'>> & { task?: Partial<TaskCard> } = {}): TaskDetail => {
  const full = card(task)
  return TaskDetail.parse({
    task: full,
    budgetUsd: 0.25,
    spentUsd: 0,
    request: { text: 'Prepara una oferta para una oficina de 90 m².', trusted: true },
    steps: [],
    questions: [],
    approvalIds: [],
    handoffIds: [],
    children: [],
    threadId: null,
    documents: [],
    result: null,
    budgetStop: null,
    ...change,
  })
}

/** What comes out of a task, as the task itself tells it. */
export const child = (change: Partial<TaskDetail['children'][number]> = {}) => ({
  id: 't-2',
  title: 'Mirar los equipos',
  status: 'working' as const,
  departmentIds: [],
  ...change,
})

export const context = (parts: StepContext['parts'], change: Partial<StepContext> = {}) =>
  StepContext.parse({
    stepId: 's-2',
    agentName: 'Agente de marketing',
    model: 'simulado',
    tools: ['documents.search', 'offers.prepare', 'work.finish'],
    parts,
    createdAt: AT,
    ...change,
  })

/**
 * The hours and the days that can be read in a text. From two of them in a row comes how long a person took to
 * answer (section 12), so the tests say which ones there are, and that there is no other.
 */
export const hoursIn = (text: string | null | undefined) =>
  text?.match(/\d{1,2}:\d{2}|\b\d{1,2} (?:ene|feb|mar|abr|may|jun|jul|ago|sept|oct|nov|dic)\b/g) ??
  []

/** Somebody else looking: what they can do, and nothing more. */
export const as = (grants: Session['grants'], change: Partial<Session> = {}): Session => ({
  ...session,
  role: 'employee',
  grants,
  ...change,
})
export const ALL: Session['grants'] = (
  ['office.edit', 'tasks.request', 'work.read', 'budget.edit', 'agents.chat'] as const
).map((permission) => ({ permission, departmentIds: null }))
