import type { TaskParty } from '@office/contracts/api'
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { writeTask, writeThing } from '../address.ts'
import { cx, WHOLE_ROW } from '../ui/index.ts'

const look = (fills: boolean) =>
  cx(
    'text-mat underline-offset-4 hover:underline',
    // As `ThingLink`: on top of what fills its row, and high enough for a finger.
    fills ? WHOLE_ROW : 'relative z-1 pointer-coarse:py-3',
  )

/** To a task: next to where one is, in the office, or to its own page. */
export function TaskLink({
  taskId,
  isBeside,
  fills = false,
  children,
}: {
  taskId: string
  /** It opens next to the page, where something else already is. */
  isBeside: boolean
  /** See `ThingLink`. */
  fills?: boolean
  children: ReactNode
}) {
  return isBeside ? (
    <Link to="." search={(now) => ({ ...now, ver: writeTask(taskId) })} className={look(fills)}>
      {children}
    </Link>
  ) : (
    <Link to="/tareas/$taskId" params={{ taskId }} className={look(fills)}>
      {children}
    </Link>
  )
}

export function DocumentLink({
  documentId,
  fills = false,
  children,
}: {
  documentId: string
  fills?: boolean
  children: ReactNode
}) {
  return (
    <Link to="/documentos/$documentId" params={{ documentId }} className={look(fills)}>
      {children}
    </Link>
  )
}

/** Whoever has something, which can be opened when it is somebody of the office. */
export function PartyLink({ party, isBeside }: { party: TaskParty; isBeside: boolean }) {
  const { type, id, label } = party
  if (type === 'department') return label
  const ver = writeThing({ type, id })
  return isBeside ? (
    <Link to="." search={(now) => ({ ...now, ver })} className={look(false)}>
      {label}
    </Link>
  ) : (
    <Link to="/" search={{ ver }} className={look(false)}>
      {label}
    </Link>
  )
}
