import type { Halt, HaltScope } from '@office/contracts/api'
import { type ReactNode, useState } from 'react'
import { canSomewhere, useSession } from '../frame/session.ts'
import { Mark } from '../inspector/parts.tsx'
import { useOffice } from '../inspector/useOffice.ts'
import { Button, buttonLook, cx, Flyout, Loading, TextField } from '../ui/index.ts'
import { useHaltOf, useHalts } from './useHalts.tsx'
import { askWhom, whoStopped } from './words.ts'

const howMany = (count: number) => `${count} ${count === 1 ? 'parado' : 'parados'}`

/** «Parar», on every page: everybody, a department or one of them, each with a single press. */
export function Halts() {
  const session = useSession()
  const stopped = useOffice().snapshot?.agents.filter(({ halted }) => halted).length ?? 0
  if (!canSomewhere(session, 'agents.halt')) return null
  return (
    <Flyout
      title="Parar agentes"
      look={cx(buttonLook('quiet'), 'max-lg:text-sm max-sm:px-1.5')}
      label={
        <>
          Parar
          {stopped > 0 && <span className="text-soft max-xl:hidden">({howMany(stopped)})</span>}
        </>
      }
      name={`Parar agentes${stopped > 0 ? ` (${howMany(stopped)})` : ''}`}
    >
      <Board />
    </Flyout>
  )
}

function Board() {
  const { snapshot } = useOffice()
  const halts = useHalts()
  const [reason, setReason] = useState('')
  if (!snapshot || !halts) return <Loading className="mt-4">Mirando quién está parado…</Loading>
  const { agents, departments } = snapshot
  const isAll = halts.some(({ scope }) => scope.type === 'organization')
  const isStopped = (id: string) =>
    halts.some(({ scope }) => scope.type !== 'organization' && scope.id === id)
  const row = { reason: reason.trim() || null, onStopped: () => setReason('') }
  // With everybody stopped, of each one there is only something to say if somebody has stopped it apart.
  const agentsOf = (id: string | null) =>
    agents.filter(
      ({ agentId, departmentId }) => departmentId === id && (!isAll || isStopped(agentId)),
    )
  const shown = departments.filter(
    ({ departmentId: id }) => !isAll || isStopped(id) || agentsOf(id).length > 0,
  )
  const agentRows = (departmentId: string | null, isWith: string | null = null) =>
    agentsOf(departmentId).map((agent) => (
      <Row
        key={agent.agentId}
        {...row}
        scope={{ type: 'agent', id: agent.agentId }}
        name={agent.name}
        agentDepartmentId={departmentId}
        stops={`Parar a ${agent.name}`}
        starts={`Poner en marcha a ${agent.name}`}
        isWith={isWith}
      />
    ))
  return (
    <div className="mt-2 space-y-4">
      <p className="text-soft">
        Dejan lo que tengan a medias como está, y no hacen nada más. Cuando los pongas en marcha,
        siguen por donde iban.
      </p>
      <TextField
        label="Por qué"
        isOptional
        hint="Lo leerá quien vea que están parados."
        maxLength={280}
        autoComplete="off"
        value={reason}
        onChange={({ target }) => setReason(target.value)}
      />
      <ul className="divide-y divide-line border-line border-y">
        <Row
          {...row}
          scope={{ type: 'organization' }}
          name="Todos los agentes"
          stops="Parar a todos los agentes"
          starts="Poner en marcha a todos los agentes"
          isStrong
        />
        {agentRows(null)}
        {shown.map(({ departmentId, name, color }) => (
          <Row
            key={departmentId}
            {...row}
            scope={{ type: 'department', id: departmentId }}
            name={name}
            mark={<Mark color={color} className="mt-2 h-1.5 w-3" />}
            stops={`Parar a todo ${name}`}
            starts={`Poner en marcha a todo ${name}`}
            isWith={isAll ? 'los demás' : null}
            isStrong
          >
            {agentRows(departmentId, isStopped(departmentId) ? 'su departamento' : null)}
          </Row>
        ))}
      </ul>
    </div>
  )
}

interface RowProps {
  scope: HaltScope
  name: string
  mark?: ReactNode
  agentDepartmentId?: string | null
  /** What its button says to whoever hears it on its own. */
  stops: string
  starts: string
  /** It is stopped with others, and there is nothing of its own to start. */
  isWith?: string | null
  isStrong?: boolean
  reason: string | null
  onStopped: () => void
  children?: ReactNode
}

function Row({
  scope,
  name,
  mark,
  agentDepartmentId,
  stops,
  starts,
  isWith,
  isStrong,
  reason,
  onStopped,
  children,
}: RowProps) {
  const it = useHaltOf({ scope, name, agentDepartmentId: agentDepartmentId ?? null })
  const { own = [], mayStop, mayStart, isBusy, failure, question } = it
  const hasRows = Array.isArray(children) ? children.length > 0 : Boolean(children)
  return (
    <li>
      <div
        className={cx('flex items-start gap-3 py-2', !isStrong && scope.type === 'agent' && 'pl-5')}
      >
        <div className="flex min-w-0 flex-1 gap-2 pt-1">
          {mark}
          <div className="min-w-0">
            <p className={cx('wrap-break-word', isStrong && 'font-[560]')}>{name}</p>
            <Why halts={own} isWith={isWith ?? null} mayStart={mayStart} />
          </div>
        </div>
        {own.length > 0
          ? mayStart && (
              <Button isSmall aria-label={starts} onClick={it.askToStart}>
                Poner en marcha
              </Button>
            )
          : mayStop &&
            !isWith && (
              <Button
                isSmall
                aria-label={stops}
                busy={isBusy && 'Parando…'}
                onClick={() => it.stop(reason, onStopped)}
              >
                Parar
              </Button>
            )}
      </div>
      {failure && <div className="pb-3">{failure}</div>}
      {question}
      {hasRows && <ul className="divide-y divide-line border-line border-t">{children}</ul>}
    </li>
  )
}

/** Who stopped it and why, and who to ask when it is not up to whoever is looking. */
export function Why({
  halts,
  isWith = null,
  mayStart,
}: {
  halts: readonly Halt[]
  isWith?: string | null
  mayStart: boolean
}) {
  const [first] = halts
  if (!first) return isWith && <p className="text-sm text-soft">Parado con {isWith}.</p>
  return (
    <div className="wrap-break-word text-sm text-soft">
      {halts.map((halt) => (
        <p key={halt.level}>{whoStopped(halt)}</p>
      ))}
      {!mayStart && <p>{askWhom(first)}</p>}
    </div>
  )
}
