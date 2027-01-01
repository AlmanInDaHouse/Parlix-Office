import type { AuditEntry, Question } from '@office/contracts/api'
import type { AuditRecord } from '../audit/index.ts'
import type { TaskRow } from './tables.ts'

type Told = Pick<AuditRecord, 'topic' | 'text' | 'details' | 'subject' | 'taskId'>

/**
 * What has been done with a task, and not what it is called: people write in it whatever they need, names and
 * salaries too, and nothing can be taken out of the log. Whoever can read the task opens it from there.
 */
export function toldOf(
  { id }: Pick<TaskRow, 'id'>,
  what: 'requested' | 'answered' | 'resumed' | 'cancelled',
  details: AuditEntry['details'] = [],
): Told {
  const subject = { type: 'task', id, label: 'Una tarea' }
  return { topic: 'work', text: DONE[what], details, subject, taskId: id }
}
const DONE = {
  requested: 'ha pedido una tarea',
  answered: 'ha contestado a una pregunta de una tarea',
  resumed: 'ha hecho seguir una tarea',
  cancelled: 'ha cancelado una tarea',
}

/** What was asked for. Neither how, nor what the answer was: that is in the task, where it can be deleted. */
export const askedInWords = (about: Question['about']) => [
  { label: 'Qué se preguntaba', value: ABOUT[about] },
]
const ABOUT: Record<Question['about'], string> = {
  responsibility: 'de qué responsabilidad es',
  information: 'un dato',
  person: 'quién se encarga',
}
