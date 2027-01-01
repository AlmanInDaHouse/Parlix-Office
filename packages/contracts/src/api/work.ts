import * as z from 'zod'
import { Id, IsoDateTime, Usd } from '../common.ts'
import { ContextPart } from '../context.ts'
import { BudgetStoppedEvent, EventActor, TaskCreatedEvent, TaskStepEvent } from '../office-event.ts'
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

/**
 * A task can be read by whoever asked for it, whoever is given it, and whoever has `work.read` in
 * any of its departments. The same goes for its steps, its thread and the texts of its events.
 *
 * What it has cost is not here but in its detail: in a list, next to who asked for each one, it would
 * be a glance away from how much each person spends, and that is not measured (section 12).
 */
export const TaskCard = z.strictObject({
  id: Id,
  title: z.string(),
  status: TaskStatus,
  origin: TaskCreatedEvent.shape.data.shape.origin,
  requestedBy: EventActor,
  /** The one it came out of. It spends from its budget, and cannot give rise to another one. */
  parentTaskId: Id.nullable(),
  /** Who has it now. Null before the orchestrator reads it, and once it is closed. */
  assignee: TaskParty.nullable(),
  /** Every one it has gone through, in order. It only grows. Empty until somebody works on it. */
  departmentIds: z.array(Id),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  closedAt: IsoDateTime.nullable(),
})
export type TaskCard = z.infer<typeof TaskCard>

const step = TaskStepEvent.shape.data.shape

export const TaskStep = z
  .strictObject({
    id: Id,
    index: step.index,
    kind: step.kind,
    status: step.status,
    title: z.string(),
    summary: z.string().nullable(),
    by: TaskParty.nullable(),
    costUsd: Usd,
    /** Null when a person did it: how long people take is not measured (section 12). */
    startedAt: IsoDateTime.nullable(),
    finishedAt: IsoDateTime.nullable(),
    /** Whether there is a record of what the agent was given (`getStepContext`). */
    hasContext: z.boolean(),
  })
  .refine(({ by, startedAt }) => by?.type !== 'person' || startedAt === null, {
    path: ['startedAt'],
    message: 'De lo que hace una persona no se dice cuánto tardó',
  })
export type TaskStep = z.infer<typeof TaskStep>

/** When nobody is clearly in charge, the orchestrator asks instead of guessing. */
export const Question = z
  .strictObject({
    id: Id,
    taskId: Id,
    agentId: Id,
    /**
     * What the answer is for. `responsibility`: which one this belongs to; it holds for this task.
     * `person`: who is in charge of a responsibility that nobody has declared, or more than one
     * person has, or whose handoff has run out of time. Whoever did not have it gets it on their
     * record, so a handoff always goes by what is declared (R18). `information`: something needed to
     * go on.
     */
    about: z.enum(['responsibility', 'person', 'information']),
    text: z.string(),
    /**
     * For a responsibility or a person, code makes the list each time it is read, with what whoever
     * asks may choose. For information, they are only suggestions.
     */
    options: z.array(z.strictObject({ id: Id, label: z.string(), detail: z.string().nullable() })),
    /** `withdrawn`: the task was cancelled before anybody answered. */
    status: z.enum(['pending', 'answered', 'withdrawn']),
    /** Null once somebody has answered: with both times, it would say how long they took (section 12). */
    askedAt: IsoDateTime.nullable(),
    answer: z
      .strictObject({
        optionId: Id.nullable(),
        /** The option as it read when it was chosen. */
        label: z.string().nullable(),
        text: z.string().nullable(),
        by: EventActor,
        at: IsoDateTime,
      })
      .nullable(),
  })
  .refine(({ askedAt, answer }) => (askedAt === null) === (answer !== null), {
    path: ['askedAt'],
    message: 'Cuándo se preguntó se dice hasta que alguien contesta, y después no',
  })
export type Question = z.infer<typeof Question>

export const QuestionAnswer = z
  .strictObject({
    /** Needed when it is about a responsibility or a person. */
    optionId: Id.nullable(),
    text: z.string().trim().min(1).max(1000).nullable(),
  })
  .refine(({ optionId, text }) => optionId !== null || text !== null, {
    message: 'Elige una opción o escribe una respuesta',
  })
export type QuestionAnswer = z.infer<typeof QuestionAnswer>

/**
 * Which limit of money does not let a task go on. It stops before spending it all: what does not fit is what comes
 * next.
 */
export const BudgetStop = z
  .strictObject({
    scope: BudgetStoppedEvent.shape.data.shape.scope,
    /** Of `task`, more money for the task is enough. Of `day` it is not: it opens tomorrow, or with another limit. */
    period: z.enum(['day', 'task']),
    limitUsd: Usd,
    spentUsd: Usd,
    /** The most that what comes next can cost. */
    neededUsd: Usd,
  })
  .refine(({ scope, period }) => (scope !== 'day' && scope !== 'task') || scope === period, {
    path: ['period'],
    message: 'El tope del día es de un día, y el de la tarea, de la tarea',
  })
export type BudgetStop = z.infer<typeof BudgetStop>

export const TaskDetail = z.strictObject({
  task: TaskCard,
  budgetUsd: Usd,
  /** By this one and by the ones that have come out of it. */
  spentUsd: Usd,
  /** Null unless it has stopped for money. Also for one that stopped before this was written down. */
  budgetStop: BudgetStop.nullable(),
  /** What was asked, word for word. For a mail, its text: it comes from outside. */
  request: z.strictObject({ text: z.string(), trusted: z.boolean() }),
  steps: z.array(TaskStep),
  questions: z.array(Question),
  approvalIds: z.array(Id),
  handoffIds: z.array(Id),
  /** What its agents have asked other departments for. Whoever cannot read one does not get to know that there is one. */
  children: z.array(TaskCard.pick({ id: true, title: true, status: true, departmentIds: true })),
  threadId: Id.nullable(),
  /**
   * Offers and other documents that came out of it. Without a title, whoever asks cannot open it: it is of that
   * department, and whoever reads its work can.
   */
  documents: z.array(
    z.strictObject({ id: Id, title: z.string().nullable(), departmentId: Id.nullable() }),
  ),
  result: z.string().nullable(),
})
export type TaskDetail = z.infer<typeof TaskDetail>

/**
 * One piece of what an agent was given. Being able to read a task does not open what its agents had
 * in front: a piece that comes from something that whoever asks could not open by itself, such as a
 * document of another department, says that it was there and nothing else.
 */
export const StepContextPart = z
  .strictObject({ part: ContextPart, withheld: z.boolean() })
  .refine(({ part, withheld }) => !withheld || (part.text === '' && part.sourceId === null), {
    path: ['part'],
    message: 'Una pieza reservada no lleva ni su texto ni de dónde sale',
  })
export type StepContextPart = z.infer<typeof StepContextPart>

/** The title goes too: it can say as much as the text. */
export const withheldPart = (part: ContextPart): StepContextPart => ({
  part: { ...part, title: 'Algo que no puedes abrir', text: '', sourceId: null },
  withheld: true,
})

/** «Qué sabía cuando lo hizo»: exactly what an agent was given for one step, piece by piece. */
export const StepContext = z.strictObject({
  stepId: Id,
  agentName: z.string(),
  model: z.string(),
  tools: z.array(z.string()),
  parts: z.array(StepContextPart),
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
    summary:
      'Cancela una tarea abierta y retira lo que esperaba a alguien. Lo que ya salió fuera no se deshace',
    /** Whoever asked for it, or whoever has `tasks.request` and can read it. The same to resume. */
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
    /**
     * Whoever has `tasks.request` and can read the task; about information, also whoever asked for
     * it. Choosing somebody who did not have the responsibility needs `people.edit` over them.
     */
    params: z.strictObject({ questionId: Id }),
    body: QuestionAnswer,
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
