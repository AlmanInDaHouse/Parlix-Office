import type { DataUsed } from '@office/contracts'
import type { AuditRecord } from '../audit/index.ts'
import { enumerated } from '../audit/index.ts'
import { labelOf } from './so-far.ts'
import type { ActionRow } from './tables.ts'
import { RULE_TEXT } from './words.ts'

type Told = Pick<
  AuditRecord,
  'topic' | 'text' | 'details' | 'subject' | 'taskId' | 'departmentId' | 'data'
>

/**
 * What has happened to an action. Neither what it says nor whom it is for: that is in the action, and nothing can
 * be taken out of the log. Nor when it was asked for: with the time of the entry, it would say how long somebody
 * took to decide.
 */
export function toldOf(row: ActionRow, what: keyof typeof DONE, more: Told['details'] = []): Told {
  const { id, agentName, taskId, departmentId, rule, dataUsed } = row
  const isOfAgent = what === 'done' || what === 'failed'
  return {
    topic: 'work',
    text: `${DONE[what]} «${labelOf(row)}»`,
    details: [
      ...(isOfAgent ? [] : [{ label: 'Quién lo pide', value: `«${agentName}»` }]),
      { label: 'Con qué datos', value: dataInWords(dataUsed) },
      { label: 'Qué dice la puerta', value: rule ? RULE_TEXT[rule] : NOBODY_ASKED },
      ...more,
    ],
    subject: { type: 'approval', id, label: 'Una acción de un agente' },
    taskId,
    departmentId,
    data: {
      tool: row.tool,
      contentHash: row.contentHash,
      rule,
      dataUsed: dataUsed.map(({ kind, id }) => `${kind} ${id}`),
    },
  }
}
const DONE = {
  approved: 'ha aprobado',
  rejected: 'ha rechazado',
  expired: 'ha dado por caducado',
  withdrawn: 'ha retirado',
  revised: 'ha cambiado',
  replaced: 'ha puesto otra en lugar de',
  done: 'ha hecho',
  failed: 'no ha podido hacer',
}
const NOBODY_ASKED = 'Su nivel de autonomía le deja hacerlo sin preguntar.'

const KINDS: Record<DataUsed['kind'], [one: string, many: string]> = {
  mail: ['un correo', 'correos'],
  document: ['un documento', 'documentos'],
  client: ['un cliente', 'clientes'],
  person: ['una ficha', 'fichas'],
  responsibility: ['una responsabilidad', 'responsabilidades'],
  device: ['un equipo', 'equipos'],
  task: ['una tarea', 'tareas'],
}
/** «un correo y 2 documentos». How they are called may have the name of somebody in it. */
function dataInWords(dataUsed: readonly DataUsed[]): string {
  const kinds = Object.entries(KINDS).flatMap(([kind, [one, many]]) => {
    const times = dataUsed.filter((data) => data.kind === kind).length
    return times === 0 ? [] : [times === 1 ? one : `${times} ${many}`]
  })
  return enumerated(kinds, 'ninguno')
}
