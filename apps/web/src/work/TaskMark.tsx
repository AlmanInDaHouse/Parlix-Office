import type { TaskStatus } from '@office/contracts/api'
import { StatusMark } from '../ui/index.ts'
import { TASK_STATUS } from './words.ts'

/** How a task is, drawn as the agents are in the office. */
export function TaskMark({ status, className }: { status: TaskStatus; className?: string }) {
  return <StatusMark {...TASK_STATUS[status]} className={className} />
}
