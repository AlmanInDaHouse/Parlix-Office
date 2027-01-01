import type { AgentLive } from '@office/contracts/api'
import { useLive } from '../live/store.ts'
import { Button } from '../ui/index.ts'
import { Why } from './Halts.tsx'
import { useHaltOf, useHalts } from './useHalts.tsx'

/** On the sheet of an agent: to stop it, or who stopped it and how it starts again. */
export function HaltOfAgent({ agent: { agentId, name, departmentId } }: { agent: AgentLive }) {
  const halts = useHalts() ?? []
  const isAll = halts.some(({ scope }) => scope.type === 'organization')
  const isOfDepartment =
    !isAll && halts.some(({ scope }) => scope.type === 'department' && scope.id === departmentId)
  const own = useHaltOf({
    scope: { type: 'agent', id: agentId },
    name,
    agentDepartmentId: departmentId,
  })
  return (
    <>
      {isOfDepartment && departmentId && <HaltOfDepartment id={departmentId} isReached />}
      {/* Of the whole company it is said above everything, on every page, and it is started again there. */}
      {own.own?.length ? (
        <div className="space-y-3">
          <Why halts={own.own} mayStart={own.mayStart} />
          {own.mayStart && <Button onClick={own.askToStart}>Volver a ponerlo en marcha</Button>}
        </div>
      ) : (
        own.mayStop &&
        !isAll &&
        !isOfDepartment && (
          <Button busy={own.isBusy && 'Parándolo…'} onClick={() => own.stop(null)}>
            Parar a este agente
          </Button>
        )
      )}
      {own.failure}
      {own.question}
    </>
  )
}

/** The same, of all the agents of a department. */
export function HaltOfDepartment({
  id,
  isReached = false,
}: {
  id: string
  /** It is on the sheet of one of its agents, which is stopped because of this. */
  isReached?: boolean
}) {
  const name = useLive(({ snapshot }) =>
    snapshot?.departments.find(({ departmentId }) => departmentId === id),
  )?.name
  const halts = useHalts() ?? []
  const isAll = halts.some(({ scope }) => scope.type === 'organization')
  const it = useHaltOf({ scope: { type: 'department', id }, name: name ?? 'este departamento' })
  return (
    <>
      {it.own?.length ? (
        <div className="space-y-3">
          <div>
            <p>{name} está parado.</p>
            <Why halts={it.own} mayStart={it.mayStart} />
          </div>
          {it.mayStart && (
            <Button onClick={it.askToStart}>
              {isReached
                ? 'Volver a poner en marcha el departamento'
                : 'Volver a ponerlos en marcha'}
            </Button>
          )}
        </div>
      ) : (
        it.mayStop &&
        !isAll && (
          <Button busy={it.isBusy && 'Parándolos…'} onClick={() => it.stop(null)}>
            Parar a los agentes de {name}
          </Button>
        )
      )}
      {it.failure}
      {it.question}
    </>
  )
}
