import { TaskStatus } from '@office/contracts/api'
import { STATUS, type StatusKey } from '@office/scene/status'

/**
 * What a page is showing, in its address: so it can be shared, gone back to and loaded again. Every
 * value is text, written as it is read: `/?ver=agent:0a000005-…`.
 */
export interface Thing {
  type: 'agent' | 'person' | 'room' | 'object' | 'device'
  /** Rooms and objects go by the one they have in the plan. */
  id: string
}
const TYPES = ['agent', 'person', 'room', 'object', 'device'] as const satisfies Thing['type'][]

export const writeThing = ({ type, id }: Thing) => `${type}:${id}`

export function readThing(text: string | null | undefined): Thing | null {
  const [, name, id = ''] = text?.match(/^(\w+):([\w-]+)$/) ?? []
  const type = TYPES.find((known) => known === name)
  return type ? { type, id } : null
}

/** A task also opens next to the office, and it is no thing of it: `?ver=task:0b…`. */
export const writeTask = (taskId: string) => `task:${taskId}`
export const readTask = (text: string | null | undefined) =>
  text?.match(/^task:([\w-]+)$/)?.[1] ?? null

/** And so does what an agent asks permission for: `?ver=approval:0c…`. */
export const writeApproval = (approvalId: string) => `approval:${approvalId}`
export const readApproval = (text: string | null | undefined) =>
  text?.match(/^approval:([\w-]+)$/)?.[1] ?? null

export interface ThingSearch {
  /** What is open next to the page. */
  ver?: string | undefined
}
export interface OfficeSearch extends ThingSearch {
  /** From above. Without it, the model as it is seen from a corner. */
  vista?: 'planta' | undefined
}
export interface ListSearch extends ThingSearch {
  departamento?: string | undefined
  estado?: StatusKey | undefined
}

/** The filters of the list of tasks. None of them is about a person, and there cannot be one (section 12). */
export interface TasksSearch {
  /** Without it, the ones that are open. */
  cuales?: 'cerradas' | 'todas' | undefined
  estado?: TaskStatus | undefined
  departamento?: string | undefined
  agente?: string | undefined
}
export interface TaskSearch {
  /** The step of which one is looking at what its agent knew. */
  paso?: string | undefined
}

/** For those that belong to no department. No identifier is a word like this one. */
export const NO_DEPARTMENT = 'ninguno'

type Raw = Record<string, unknown>
const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined)

export const thingSearch = ({ ver }: Raw): ThingSearch => ({ ver: text(ver) })
export const officeSearch = (raw: Raw): OfficeSearch => ({
  ...thingSearch(raw),
  vista: raw.vista === 'planta' ? 'planta' : undefined,
})
export const listSearch = (raw: Raw): ListSearch => ({
  ...thingSearch(raw),
  departamento: text(raw.departamento),
  estado: Object.keys(STATUS).find((key): key is StatusKey => key === raw.estado),
})

export const tasksSearch = (raw: Raw): TasksSearch => ({
  cuales: raw.cuales === 'cerradas' || raw.cuales === 'todas' ? raw.cuales : undefined,
  estado: TaskStatus.options.find((status) => status === raw.estado),
  departamento: text(raw.departamento),
  agente: text(raw.agente),
})
export const taskSearch = ({ paso }: Raw): TaskSearch => ({ paso: text(paso) })

/** The router's own would read a department called `12` as a number, and would write `agent%3A12`. */
export const parseSearch = (search: string): Record<string, string> =>
  Object.fromEntries(new URLSearchParams(search))

export function stringifySearch(search: object) {
  const values = Object.entries(search).filter(([, value]) => text(value) !== undefined)
  const written = new URLSearchParams(values as [string, string][]).toString()
  return written && `?${written.replaceAll('%3A', ':')}`
}
