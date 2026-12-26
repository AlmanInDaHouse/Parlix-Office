import * as z from 'zod'
import { Id, IsoDateTime, Usd } from '../common.ts'
import { EventActor, TaskCreatedEvent, TaskStepEvent } from '../office-event.ts'
import { ApiError, Done, endpoint } from './endpoint.ts'

// --- Tasks (R14) -----------------------------------------------------------------------------

export const TaskStatus = z.enum([
  'queued',
  'working',
  'waiting_approval',
  'waiting_person',
  'stuck',
  'budget_stopped',
  'done',
  'failed',
  'cancelled',
])
export type TaskStatus = z.infer<typeof TaskStatus>

/** Whoever has the task or did the step. `label` is the name at that moment. */
export const TaskParty = z.strictObject({
  type: z.enum(['agent', 'person', 'department']),
  id: Id,
  label: z.string(),
})
export type TaskParty = z.infer<typeof TaskParty>

export const TaskCard = z.strictObject({
  id: Id,
  title: z.string(),
  status: TaskStatus,
  origin: TaskCreatedEvent.shape.data.shape.origin,
  requestedBy: EventActor,
  /** Who has it now. Null before the orchestrator reads it, and once it is closed. */
  assignee: TaskParty.nullable(),
  departmentId: Id.nullable(),
  budgetUsd: Usd,
  spentUsd: Usd,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  closedAt: IsoDateTime.nullable(),
})
export type TaskCard = z.infer<typeof TaskCard>

const step = TaskStepEvent.shape.data.shape

export const TaskStep = z.strictObject({
  id: Id,
  index: step.index,
  kind: step.kind,
  status: step.status,
  title: z.string(),
  summary: z.string().nullable(),
  by: TaskParty.nullable(),
  costUsd: Usd,
  startedAt: IsoDateTime.nullable(),
  finishedAt: IsoDateTime.nullable(),
  /** Whether there is a record of what the agent was given (`getStepContext`). */
  hasContext: z.boolean(),
})
export type TaskStep = z.infer<typeof TaskStep>

/** When nobody is clearly in charge, the orchestrator asks instead of guessing. */
export const Question = z.strictObject({
  id: Id,
  taskId: Id,
  agentId: Id,
  text: z.string(),
  options: z.array(z.strictObject({ id: Id, label: z.string(), detail: z.string().nullable() })),
  askedAt: IsoDateTime,
  answer: z
    .strictObject({
      optionId: Id.nullable(),
      text: z.string().nullable(),
      by: EventActor,
      at: IsoDateTime,
    })
    .nullable(),
})
export type Question = z.infer<typeof Question>

export const TaskDetail = z.strictObject({
  task: TaskCard,
  /** What was asked, word for word. For a mail, its text: it comes from outside. */
  request: z.strictObject({ text: z.string(), trusted: z.boolean() }),
  steps: z.array(TaskStep),
  questions: z.array(Question),
  approvalIds: z.array(Id),
  handoffIds: z.array(Id),
  threadId: Id.nullable(),
  /** Offers and other documents that came out of it. */
  documentIds: z.array(Id),
  result: z.string().nullable(),
})
export type TaskDetail = z.infer<typeof TaskDetail>

/** «Qué sabía cuando lo hizo»: exactly what an agent was given for one step, piece by piece. */
export const StepContext = z.strictObject({
  stepId: Id,
  agentName: z.string(),
  model: z.string(),
  tools: z.array(z.string()),
  parts: z.array(
    z.strictObject({
      kind: z.enum([
        'instructions',
        'task',
        'department',
        'responsibilities',
        'document',
        'mail',
        'previous',
        'tool_result',
      ]),
      title: z.string(),
      text: z.string(),
      /** False for anything written outside the company. */
      trusted: z.boolean(),
      sourceId: Id.nullable(),
    }),
  ),
  createdAt: IsoDateTime,
})
export type StepContext = z.infer<typeof StepContext>

export const TaskRequest = z.strictObject({
  text: z.string().trim().min(1).max(8000),
  /** Null: the company's limit per task. It can only be lower. */
  budgetUsd: Usd.nullable(),
})
export type TaskRequest = z.infer<typeof TaskRequest>

// --- Chat (R13) ------------------------------------------------------------------------------

export const ChatMessage = z.strictObject({
  id: Id,
  from: z.enum(['person', 'agent']),
  author: z.string(),
  text: z.string(),
  at: IsoDateTime,
  /** Tasks the agent opened while answering. */
  taskIds: z.array(Id),
  failed: z.boolean(),
})
export type ChatMessage = z.infer<typeof ChatMessage>

export const ChatRequest = z.strictObject({ text: z.string().trim().min(1).max(4000) })
export type ChatRequest = z.infer<typeof ChatRequest>

/** POST a `ChatRequest` here and the answer comes back as server-sent events. */
export const CHAT_STREAM_PATH = '/api/agents/{agentId}/chat'
/** Name of the SSE event that carries a `ChatStreamEvent`. */
export const CHAT_STREAM_NAME = 'chat'

export const ChatStreamEvent = z.discriminatedUnion('type', [
  /** What the person wrote, already saved. Always the first one. */
  z.strictObject({ type: z.literal('received'), message: ChatMessage }),
  z.strictObject({ type: z.literal('text'), delta: z.string() }),
  /** The agent is using a tool: «Consultando la tarifa». */
  z.strictObject({ type: z.literal('tool'), label: z.string() }),
  /** Discard the text so far: the answer starts again after a restart. */
  z.strictObject({ type: z.literal('restarted') }),
  /** The whole answer, already saved. Always the last one, unless it fails. */
  z.strictObject({ type: z.literal('finished'), message: ChatMessage }),
  z.strictObject({ type: z.literal('failed'), error: ApiError.shape.error }),
])
export type ChatStreamEvent = z.infer<typeof ChatStreamEvent>

const taskParams = z.strictObject({ taskId: Id })
const page = {
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
}

export const workEndpoints = {
  listTasks: endpoint({
    method: 'get',
    path: '/api/tasks',
    summary: 'Tareas, de la que cambió hace menos a la que cambió hace más',
    query: z.strictObject({
      ...page,
      status: TaskStatus.optional(),
      view: z.enum(['open', 'closed', 'all']).default('open'),
      departmentId: Id.optional(),
      agentId: Id.optional(),
    }),
    response: z.strictObject({ tasks: z.array(TaskCard), nextCursor: z.string().nullable() }),
  }),
  getTask: endpoint({
    method: 'get',
    path: '/api/tasks/{taskId}',
    summary: 'Una tarea con sus pasos',
    params: taskParams,
    response: TaskDetail,
  }),
  createTask: endpoint({
    method: 'post',
    path: '/api/tasks',
    summary: 'Pide algo al orquestador',
    body: TaskRequest,
    response: TaskCard,
  }),
  cancelTask: endpoint({
    method: 'post',
    path: '/api/tasks/{taskId}/cancel',
    summary: 'Cancela una tarea abierta. Lo que ya salió fuera no se deshace',
    params: taskParams,
    response: TaskCard,
  }),
  resumeTask: endpoint({
    method: 'post',
    path: '/api/tasks/{taskId}/resume',
    summary: 'Sigue con una tarea atascada o parada por presupuesto',
    params: taskParams,
    /** More money for this task, needed if it had run out. Requires `budget.edit`. */
    body: z.strictObject({ extraBudgetUsd: Usd.max(100).nullable() }),
    response: TaskCard,
  }),
  answerQuestion: endpoint({
    method: 'post',
    path: '/api/questions/{questionId}/answer',
    summary: 'Contesta a lo que pregunta el orquestador',
    params: z.strictObject({ questionId: Id }),
    body: z.strictObject({ optionId: Id.nullable(), text: z.string().trim().max(1000).nullable() }),
    response: Question,
  }),
  getStepContext: endpoint({
    method: 'get',
    path: '/api/tasks/{taskId}/steps/{stepId}/context',
    summary: 'Qué sabía el agente cuando hizo ese paso',
    params: z.strictObject({ taskId: Id, stepId: Id }),
    response: StepContext,
  }),
  getChat: endpoint({
    method: 'get',
    path: '/api/agents/{agentId}/chat',
    summary: 'Mi conversación con un agente, de lo más antiguo a lo más reciente',
    params: z.strictObject({ agentId: Id }),
    response: z.strictObject({ messages: z.array(ChatMessage) }),
  }),
  clearChat: endpoint({
    method: 'delete',
    path: '/api/agents/{agentId}/chat',
    summary: 'Borra mi conversación con un agente',
    params: z.strictObject({ agentId: Id }),
    response: Done,
  }),
}
