import type { Database } from '../../db/index.ts'
import type { EventHub } from '../../events/index.ts'
import type { Flow } from '../../flows/index.ts'
import type { ModelPort } from '../../ports/model.ts'
import type { StoragePort } from '../../ports/storage.ts'
import { openSlots } from '../../slots.ts'
import { openModelCalls } from '../agents/index.ts'
import type { OutsideTools } from '../approvals/index.ts'
import { openTaskFlow } from './advance.ts'
import { openTurnFlow } from './turn.ts'

export { tasksOfActions } from './actions.ts'
export { tasksOfMail } from './arrivals.ts'
export { answerQuestion, createTask } from './ask.ts'
export { forgetPerson } from './forget.ts'
export { mailFacts, tasksOfMails } from './mails.ts'
export { askedForTask, readableTitles, readTask } from './read.ts'
export { workRoutes } from './routes.ts'
export { resumeWork, workOfAgent } from './stops.ts'
export { waitingInTasks } from './waiting.ts'
export { openWatcher, watchOnTime } from './watcher.ts'

export interface WorkDependencies {
  database: Database
  hub: EventHub
  models: ModelPort
  storage: StoragePort
  /** How each tool that reaches outside the company is done. */
  outside: OutsideTools
  now?: () => Date
  /** How long the orchestrator stands at the desk of whoever gets the work, for everybody to see it. */
  visitMs?: number
  /** How long is waited before asking a model that did not answer again, each time. As many as tries. */
  waitsMs?: readonly number[]
  /** How often whoever is thinking gives a sign of life. */
  beatMs?: number
}

/** How many agents can be thinking at once. The rest wait: it is one small computer, and money goes fast. */
const THINKING_MAX = 4

/** The flow of a task and the flow of a turn, for the worker. */
export function openWorkFlows({
  database,
  hub,
  models,
  storage,
  outside,
  now = () => new Date(),
  visitMs = 8000,
  waitsMs,
  beatMs,
}: WorkDependencies): Flow[] {
  const callModel = openModelCalls({ database, hub, models, now })
  const slots = openSlots(THINKING_MAX)
  return [
    openTaskFlow({ now, visitMs }),
    openTurnFlow({
      database,
      hub,
      models,
      storage,
      outside,
      callModel,
      slots,
      now,
      ...(waitsMs && { waitsMs }),
      ...(beatMs && { beatMs }),
    }),
  ]
}
