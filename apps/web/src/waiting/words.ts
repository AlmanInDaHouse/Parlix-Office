import type { WaitingItem } from '@office/contracts/api'
import { TASK_STATUS, type TaskLook } from '../work/words.ts'

/** «Te esperan 3 cosas». Without a number there is no «unas cuantas»: it is not known, and it is said. */
export const howMany = (count: number | undefined) =>
  count === undefined
    ? 'Mirando si te espera algo…'
    : count === 0
      ? 'No te espera nada'
      : count === 1
        ? 'Te espera una cosa'
        : `Te esperan ${count} cosas`

/** What is expected of whoever is looking, drawn as the agent that asks for it is in the office. */
export const WAITING_LOOK: Record<WaitingItem['kind'], TaskLook> = {
  approval: { ...TASK_STATUS.waiting_approval, label: 'Espera tu permiso' },
  question: { ...TASK_STATUS.waiting_person, label: 'Espera tu respuesta' },
  handoff: { ...TASK_STATUS.waiting_person, label: 'Te pasa un trabajo' },
  outgoing_mail: { ...TASK_STATUS.stuck, label: 'Un correo sin salir' },
  stuck_task: { ...TASK_STATUS.stuck, label: 'Tarea atascada' },
  budget_task: { ...TASK_STATUS.budget_stopped, label: 'Tarea parada por dinero' },
}

/** What the screens of today cannot solve yet. They are told all the same: they are waiting. */
export const IS_PENDING: readonly WaitingItem['kind'][] = ['handoff', 'outgoing_mail']

const ended = (text: string) => (/[.?!…»]$/.test(text) ? text : `${text}.`)
/** What a screen reader says when something new waits for this person. */
export const newsOf = (items: readonly Pick<WaitingItem, 'title' | 'detail'>[]) => {
  const [item, ...more] = items
  if (!item) return ''
  if (more.length > 0) return `Te esperan ${items.length} cosas nuevas.`
  return [`Te espera algo nuevo: ${ended(item.title)}`, item.detail && ended(item.detail)]
    .filter(Boolean)
    .join(' ')
}
