import { eq } from 'drizzle-orm'
import type { TasksOfActions } from '../approvals/index.ts'
import { wakeTask } from './advance.ts'
import { askedForTask, readableTask, readableTitles } from './read.ts'
import { show } from './show.ts'
import { holdTask } from './steps.ts'
import { task } from './tables.ts'

/** What `approvals` has to know of a task. It cannot ask for it, because work is done with it: see its `tasks.ts`. */
export const tasksOfActions: TasksOfActions = {
  async change(tx, taskId, change) {
    const held = await holdTask(tx, eq(task.id, taskId))
    const result = await change(held === null)
    if (held) {
      held.hasMoved = true
      await show(tx, held)
      await wakeTask(tx, taskId)
    }
    return result
  },
  isReadable: readableTask,
  isAskedBy: askedForTask,
  titles: readableTitles,
}
