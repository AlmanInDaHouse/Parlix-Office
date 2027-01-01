import type { AuditEntry, Question } from '@office/contracts/api'
import type { AuditRecord } from '../audit/index.ts'
import { labelOf } from '../people/index.ts'
import type { TaskRow } from './tables.ts'
import { line, quoted } from './words.ts'

type Told = Pick<AuditRecord, 'topic' | 'text' | 'details' | 'subject' | 'taskId'>

/** Enough to know which one it was. */
const NAME_MAX = 60

/**
 * What has been done with a task. Of what it is called stays only the beginning, and up to the first word that
 * tells something about somebody: people write in it whatever they need, and nothing can be taken out of the log.
 */
export function toldOf(
  { id, title }: Pick<TaskRow, 'id' | 'title'>,
  what: 'requested' | 'answered' | 'resumed' | 'cancelled',
  details: AuditEntry['details'] = [],
): Told {
  const label = labelOf(line(title, NAME_MAX), 'Una tarea')
  const text = `${DONE[what]} ${quoted(label)}`
  return { topic: 'work', text, details, subject: { type: 'task', id, label }, taskId: id }
}
const DONE = {
  requested: 'ha pedido la tarea',
  answered: 'ha contestado a una pregunta de la tarea',
  resumed: 'ha hecho seguir la tarea',
  cancelled: 'ha cancelado la tarea',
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
