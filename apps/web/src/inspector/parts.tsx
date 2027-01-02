import type { RoomKind } from '@office/contracts'
import type { AgentLive } from '@office/contracts/api'
import { Link } from '@tanstack/react-router'
import { Children, type ReactNode } from 'react'
import { type Thing, writeThing } from '../address.ts'
import { useLive } from '../live/store.ts'
import { buttonLook, cx, WHOLE_ROW } from '../ui/index.ts'
import type { Place } from './places.ts'

export const ROOM_KINDS: Record<RoomKind, string> = {
  department: 'Departamento',
  boss: 'Despacho del jefe',
  meeting: 'Reuniones',
  common: 'Zona común',
}

/** Opens something next to the page where one already is. */
export function ThingLink({
  thing,
  fills = false,
  children,
}: {
  thing: Thing
  /** When it is what its row is about: then all of the row opens it. The row has to be `relative`. */
  fills?: boolean
  children: ReactNode
}) {
  return (
    <Link
      to="."
      search={(now) => ({ ...now, ver: writeThing(thing) })}
      className={cx(
        'text-mat underline-offset-4 hover:underline',
        // On top of what fills its row. And a line of text is too low for a finger.
        fills ? WHOLE_ROW : 'relative z-1 pointer-coarse:py-3',
      )}
    >
      {children}
    </Link>
  )
}

/** For the foot of what is open: the office goes to it and marks it. */
export function SeeInOffice({ thing }: { thing: Thing }) {
  return (
    <Link to="/" search={{ ver: writeThing(thing) }} className={buttonLook('primary')}>
      Ver en la oficina
    </Link>
  )
}

/** A small mark of a colour that somebody has chosen. It says nothing that is not next to it. */
export function Mark({ color, className }: { color: string; className: string }) {
  return (
    <span
      aria-hidden="true"
      className={cx('shrink-0 forced-color-adjust-none', className)}
      style={{ background: color }}
    />
  )
}

/** What the row of an agent is about, so it fills it. */
export function AgentName({ agent }: { agent: AgentLive }) {
  return (
    <span className="flex gap-2">
      <Mark color={agent.color} className="mt-1.5 size-3" />
      {/* As wide as what is left: a very long word goes on in the next line, and not over its state. */}
      <span className="wrap-break-word min-w-0">
        <ThingLink thing={{ type: 'agent', id: agent.agentId }} fills>
          {agent.name}
        </ThingLink>
      </span>
    </span>
  )
}

/** What a department is called, to put it in a sentence. */
export const useDepartmentName = (id: string | null) =>
  useLive(({ snapshot }) => snapshot?.departments.find(({ departmentId }) => departmentId === id))
    ?.name

export function DepartmentName({ id }: { id: string | null }) {
  const department = useLive((state) =>
    state.snapshot?.departments.find(({ departmentId }) => departmentId === id),
  )
  if (!department) return <span className="text-soft">Sin departamento</span>
  return (
    <span className="flex gap-2">
      <Mark color={department.color} className="mt-2 h-1.5 w-3" />
      {department.name}
    </span>
  )
}

/** The room it is in, which can be opened, and how it is in it. */
export function PlaceText({
  place,
  how = place ? null : 'Todavía no está en la planta',
}: {
  place: Place | null
  how?: string | null
}) {
  const room = place?.room
  return (
    <>
      {room && <ThingLink thing={{ type: 'room', id: room.id }}>{room.name}</ThingLink>}
      {place && !room && 'Fuera de las salas'}
      {how && <span className={place ? 'block text-sm text-soft' : 'text-soft'}>{how}</span>}
    </>
  )
}

/** A part of a sheet with a list in it, or what to say when it is empty. */
export function Part({
  title,
  none,
  children,
}: {
  title: string
  none: string
  children: ReactNode
}) {
  return (
    <section>
      <h3 className="lettering-label text-sm text-soft">{title}</h3>
      {Children.count(children) > 0 ? (
        <ul className="mt-1 divide-y divide-line border-line border-y">{children}</ul>
      ) : (
        <p className="mt-1">{none}</p>
      )}
    </section>
  )
}
