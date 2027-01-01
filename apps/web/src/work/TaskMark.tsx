import type { TaskStatus } from '@office/contracts/api'
import { StatusMark } from '../ui/index.ts'
import { TASK_STATUS } from './words.ts'

/** How a task is, drawn as the agents are in the office. `waits` only if it waits for whoever is looking. */
export function TaskMark({
  status,
  waits,
  className,
}: {
  status: TaskStatus
  waits?: boolean
  className?: string
}) {
  return <StatusMark {...TASK_STATUS[status]} {...(waits && { waits })} className={className} />
}
