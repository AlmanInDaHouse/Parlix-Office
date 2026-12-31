import type { Flow, FlowRun } from '../../flows/index.ts'

// Only their names. Whoever starts or wakes one does not need to know what it does, and what it does needs to
// start others: with both in the same place, everything would import everything.

/** A task from beginning to end. Its id is `task.run_id`: if it breaks, another one goes on with the task. */
export const TASK_FLOW = { name: 'work.task' } satisfies Pick<Flow, 'name'>
/** What an agent does of a task without letting go of it. Its id is `task_step.turn_id`. */
export const TURN_FLOW = { name: 'work.turn' } satisfies Pick<Flow, 'name'>

/** Whoever has something to tell a flow wakes it, and a lost call is made again: this is only in case. */
export const A_DAY_S = 86_400

export type { Flow, FlowRun }
