import type {
  Question,
  QuestionAnswer,
  TaskCard,
  TaskDetail,
  TaskRequest,
} from '@office/contracts/api'
import type { Database } from '../../db/index.ts'
import type { EventHub } from '../../events/index.ts'
import type { Flow } from '../../flows/index.ts'
import type { OrgContext } from '../../http/context.ts'
import type { ModelPort } from '../../ports/model.ts'
import type { StoragePort } from '../../ports/storage.ts'

// Only the tables are done. What follows is what test/db/tasks-crash.test.ts asks for, which is red until it
// exists: no route nor worker reaches it. Where it goes from here is in docs/relevo/203-tareas.md.
const pending = (what: string) => new Error(`Pendiente de la spec 203: ${what}`)

export interface WorkDependencies {
  database: Database
  hub: EventHub
  models: ModelPort
  storage: StoragePort
}

/** The flow of a task and the flow of a turn, for the worker. */
export function openWorkFlows(_dependencies: WorkDependencies): Flow[] {
  throw pending('los flujos de tarea y de turno')
}

export async function createTask(_context: OrgContext, _request: TaskRequest): Promise<TaskCard> {
  throw pending('pedir una tarea')
}

export async function readTask(_context: OrgContext, _taskId: string): Promise<TaskDetail> {
  throw pending('leer una tarea')
}

export async function answerQuestion(
  _context: OrgContext,
  _questionId: string,
  _answer: QuestionAnswer,
): Promise<Question> {
  throw pending('contestar una pregunta')
}
