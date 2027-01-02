import type { BudgetStop, TaskDetail, TaskStatus, TaskStep } from '@office/contracts/api'
import { STATUS, type StatusLook } from '@office/scene/status'
import { money } from '../format.ts'

/** How a task is, with the drawings and the colours of the office: what is said of an agent and of its work
 * has to look the same. A task is a «she», and it can also be things that no agent is. */
export type TaskLook = Pick<StatusLook, 'icon' | 'light' | 'dark'> & { label: string }

const CROSS =
  'M6.6 4.3 12 9.7l5.4-5.4 2.3 2.3-5.4 5.4 5.4 5.4-2.3 2.3-5.4-5.4-5.4 5.4-2.3-2.3L9.7 12 4.3 6.6z'
export const TASK_STATUS: Record<TaskStatus, TaskLook> = {
  queued: { ...STATUS.idle, label: 'Sin empezar' },
  working: { ...STATUS.working, label: 'En marcha' },
  waiting_approval: { ...STATUS.waiting_approval, label: 'Espera un permiso' },
  waiting_person: { ...STATUS.waiting_person, label: 'Espera una respuesta' },
  stuck: { ...STATUS.stuck, label: 'Atascada' },
  budget_stopped: { ...STATUS.budget_stopped, label: 'Parada por dinero' },
  done: { ...STATUS.done, label: 'Terminada' },
  failed: { ...STATUS.halted, icon: CROSS, label: 'No ha salido' },
  cancelled: { ...STATUS.idle, icon: CROSS, label: 'Cancelada' },
}

const CLOSED: readonly TaskStatus[] = ['done', 'failed', 'cancelled']
export const isClosed = (status: TaskStatus) => CLOSED.includes(status)
export const statesIn = (view: 'open' | 'closed' | 'all') =>
  (Object.keys(TASK_STATUS) as TaskStatus[]).filter(
    (status) => view === 'all' || isClosed(status) === (view === 'closed'),
  )

/** Of another task that this one is waiting for, when it is not going to end on its own. */
const STOPPED: Partial<Record<TaskStatus, string>> = {
  stuck: 'que se ha atascado',
  budget_stopped: 'que se ha parado por dinero',
  waiting_person: 'que tiene una pregunta sin contestar',
  waiting_approval: 'que espera un permiso',
}

export interface Around {
  /** The agents that a person has stopped. The task does not say it: it only says that it goes on. */
  haltedIds: readonly string[]
  orchestratorId?: string | undefined
}

const isOpen = ({ finishedAt }: TaskStep) => finishedAt === null

/** What is going on, in one sentence, for whoever has just come. Null when it has ended. */
export function whatNow(
  { task, steps, children }: Pick<TaskDetail, 'task' | 'steps' | 'children'>,
  { haltedIds, orchestratorId }: Around,
): string | null {
  const isHalted = (id: string | undefined) => id !== undefined && haltedIds.includes(id)
  switch (task.status) {
    case 'queued':
      return isHalted(orchestratorId)
        ? 'El orquestador está parado por una persona. La leerá cuando lo vuelvan a poner en marcha.'
        : 'El orquestador todavía no la ha leído.'
    case 'working': {
      const { assignee } = task
      const doing = steps.findLast((step) => isOpen(step) && step.kind !== 'assign')
      if (doing && assignee && isHalted(assignee.id)) {
        return `La tiene ${assignee.label}, parado por una persona. No sigue hasta que lo vuelvan a poner en marcha.`
      }
      if (doing) {
        const who = doing.by?.label ?? 'Alguien'
        return doing.status === 'started'
          ? `${who} está con «${doing.title}».`
          : `Ahora le toca a ${who}: «${doing.title}».`
      }
      const left = children.filter(({ status }) => !isClosed(status))
      const stopped = left.find(({ status }) => STOPPED[status])
      if (stopped) return `Espera a «${stopped.title}», ${STOPPED[stopped.status]}.`
      if (left[0]) return `Espera a que acabe «${left[0].title}».`
      return 'El orquestador está viendo cómo seguir.'
    }
    case 'waiting_approval':
      return 'Un agente quiere hacer algo, y no lo hará hasta que una persona le dé permiso.'
    case 'waiting_person':
      return 'El orquestador ha preguntado algo, y no sigue hasta que una persona conteste.'
    case 'stuck':
      return 'Se ha quedado a medias y ya nadie sigue con ella.'
    case 'budget_stopped':
      return 'Ha llegado a un tope de gasto, y no se gasta más hasta que alguien lo decida.'
    default:
      return null
  }
}

/** Why it has stopped: whoever left it has written it in the step that is waiting. */
export const reasonOf = ({ steps }: Pick<TaskDetail, 'steps'>) =>
  steps.findLast((step) => isOpen(step) && step.status === 'waiting' && step.summary !== null)
    ?.summary ?? null

const WHOSE_DAY: Record<BudgetStop['scope'], string> = {
  day: 'toda la empresa',
  department: 'su departamento',
  agent: 'ese agente',
  // Of the task there is no limit for each day.
  task: 'esta tarea',
}

/**
 * What to do about the limit that has stopped it. More money for the task does nothing when what has run out is
 * what can be spent today. Without `stop` nobody knows which one it was: it was left before that was kept.
 */
export function wayOut(stop: BudgetStop | null): { takesMore: boolean; text: string } {
  if (!stop) {
    const text =
      'Solo sube el tope de esta tarea. Si lo que se ha acabado es lo de hoy, no basta: espera a mañana.'
    return { takesMore: true, text }
  }
  if (stop.period === 'day') {
    // It is also read on the days after, so it does not say «hoy» nor «mañana».
    const text = `Es el tope diario de ${WHOSE_DAY[stop.scope]}: añadir dinero a la tarea no sirve. Puede seguir al día siguiente, o antes si sube el tope quien lo lleva.`
    return { takesMore: false, text }
  }
  // Up to the next cent. Rounded first, or what is exact in the database would not be here.
  const missing = Number((stop.spentUsd + stop.neededUsd - stop.limitUsd).toFixed(6))
  const more = Math.max(0.01, Math.ceil(Number((missing * 100).toFixed(4))) / 100)
  return {
    takesMore: true,
    text: `Con ${money(more)} más puede dar el siguiente paso. Para acabar puede necesitar algo más.`,
  }
}

/** How a step is, when it is not simply done. Said with words, next to its mark. */
export const STEP_STATE: Record<TaskStep['status'], string> = {
  started: 'Lo está haciendo',
  waiting: 'Todavía no ha empezado',
  done: 'Hecho',
  failed: 'No ha salido',
  skipped: 'No se ha hecho',
}
