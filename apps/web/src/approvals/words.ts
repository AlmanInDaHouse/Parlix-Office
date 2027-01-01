import { type Action, type ActionPreview, previewOf, TOOLS } from '@office/contracts'
import type { Approval } from '@office/contracts/api'
import { when } from '../format.ts'
import { TASK_STATUS, type TaskLook } from '../work/words.ts'

/** What it is, with the words that the company uses for it. */
export const titleOf = ({ action: { tool } }: Pick<Approval, 'action'>) =>
  Object.entries(TOOLS).find(([name]) => name === tool)?.[1].label ??
  'Hacer algo fuera de lo normal'

/** How a request is, drawn as the work and the agents are. `isMine`, when it is this person who decides. */
export function lookOf({ status, outcome }: Approval, isMine = false): TaskLook {
  switch (status) {
    case 'pending':
      return isMine
        ? { ...TASK_STATUS.waiting_approval, label: 'Espera tu permiso' }
        : TASK_STATUS.waiting_approval
    case 'approved':
      // To say yes is not to have it done, and there may be a good while between one and the other.
      return !outcome
        ? { ...TASK_STATUS.queued, label: 'Aprobado, aún sin hacer' }
        : outcome.status === 'done'
          ? { ...TASK_STATUS.done, label: 'Aprobado y hecho' }
          : { ...TASK_STATUS.failed, label: 'Aprobado, pero no se ha podido hacer' }
    case 'rejected':
      return { ...TASK_STATUS.failed, label: 'Rechazado' }
    case 'expired':
      return { ...TASK_STATUS.cancelled, label: 'Caducado' }
    case 'superseded':
      return { ...TASK_STATUS.cancelled, label: 'Cambiado' }
    case 'withdrawn':
      return { ...TASK_STATUS.cancelled, label: 'Retirado' }
  }
}

const isMail = ({ action }: Pick<Approval, 'action'>) => action.tool.startsWith('mail.')

/** Who has decided and what has come of it, in a sentence or two. */
export function whatHappened(approval: Approval, isHalted = false): string {
  const { status, decided, outcome } = approval
  const who = decided?.by.label ?? 'alguien'
  switch (status) {
    case 'pending':
      return 'No se hará nada hasta que una persona lo decida.'
    case 'approved': {
      const said = `Lo ha aprobado ${who}`
      if (!outcome) {
        return isHalted
          ? `${said}. El agente está parado. No se hará hasta que alguien lo vuelva a poner en marcha.`
          : `${said}. Cuando se haga, lo verás aquí.`
      }
      if (outcome.status === 'failed') return `${said}, pero no se ha hecho: ${outcome.detail}`
      return isMail(approval)
        ? `${said}. El correo ha salido hacia la bandeja de salida; eso no quiere decir que lo hayan recibido.`
        : `${said}, y ya está hecho.`
    }
    case 'rejected':
      return decided?.note ? `Lo ha rechazado ${who}: «${decided.note}»` : `Lo ha rechazado ${who}.`
    case 'expired':
      return 'Se acabó el plazo sin que nadie decidiera, y lo que caduca no se hace.'
    case 'superseded':
      return 'Alguien ha cambiado lo que se iba a hacer, y hay otra petición en su lugar.'
    case 'withdrawn':
      return 'Ya no hace falta, y no se va a hacer.'
  }
}

/**
 * When a person decided. It is the only hour that a decided one has, and never of one that has been changed: the
 * one that took its place says when it was asked for. It may not come, and then it is not said.
 */
export function decidedWhen({ status, decided }: Pick<Approval, 'status' | 'decided'>) {
  const at: string | null | undefined = decided?.at
  return at && (status === 'approved' || status === 'rejected') ? when(at) : null
}

const PARTS: Partial<Record<keyof Extract<ActionPreview, { kind: 'mail' }>, string>> = {
  to: 'A quién va',
  from: 'Desde qué dirección',
  subject: 'El asunto',
  notice: 'El aviso de que escribe una IA',
  body: 'El texto',
  signature: 'La firma',
}

/** Everything that will be done, by parts, to compare one with another. */
function partsOf(action: Action): { name: string; value: string; isLong?: boolean }[] {
  const preview = previewOf(action)
  if (preview.kind === 'fields') {
    return preview.fields.map(({ label, value }) => ({ name: label, value }))
  }
  return Object.entries(preview).flatMap(([key, value]) => {
    const name = PARTS[key as keyof typeof PARTS]
    return name ? { name, value: value ?? 'Ninguno', isLong: key === 'body' } : []
  })
}

/** What is not the same any more, with how it is now. */
export function changesBetween(before: Action, now: Action) {
  const was = new Map(partsOf(before).map(({ name, value }) => [name, value]))
  const is = partsOf(now)
  const gone = [...was.keys()].filter((name) => !is.some((part) => part.name === name))
  return [
    ...is.filter(({ name, value }) => was.get(name) !== value),
    ...gone.map((name) => ({ name, value: 'Ya no está', isLong: false })),
  ]
}

/** In the place of the name of what whoever is looking cannot open. The server writes it: see `whatIsNamed`. */
export const CLOSED = 'Algo que no puedes abrir'
