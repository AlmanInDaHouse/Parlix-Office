import { type AgentLive, can, type Halt, type HaltScope, type Session } from '@office/contracts/api'
import { useMutation, useQuery } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { read, write } from '../api/queries.ts'
import { useSession } from '../frame/session.ts'
import { useOffice } from '../inspector/useOffice.ts'
import { Confirm } from '../ui/index.ts'
import { UnsentAbout } from '../work/Unsent.tsx'
import { afterLifting, capital, isSameScope, wordsOf } from './words.ts'

const haltsQuery = read('listHalts')

/** What is stopped, who did it and why, of what whoever is looking can see. */
export const useHalts = () => useQuery(haltsQuery).data?.halts

/** The department that somebody has to run to stop this, or null when it takes the whole company. */
const departmentOf = (scope: HaltScope, agentDepartmentId: string | null) =>
  scope.type === 'organization' ? null : scope.type === 'department' ? scope.id : agentDepartmentId

/** What the owner stops, whoever runs the department does not start again. */
const mayLift = (who: Pick<Session, 'grants'>, { level }: Halt, departmentId: string | null) =>
  can(who, 'agents.halt', level === 'organization' ? null : departmentId)

/**
 * Stopping and starting again one agent, a department or everybody. To stop does not ask twice, because it can be
 * in a hurry and everything stays where it is. To start again does, and it says what will go on.
 */
export function useHaltOf({
  scope,
  name,
  agentDepartmentId = null,
}: {
  scope: HaltScope
  /** Of the agent or of the department. */
  name: string
  agentDepartmentId?: string | null
}) {
  const session = useSession()
  const halts = useHalts()
  const act = useMutation(write('haltAgents'))
  const [isAsking, setAsking] = useState(false)
  const departmentId = departmentOf(scope, agentDepartmentId)
  const own = (halts ?? []).filter((halt) => isSameScope(halt.scope, scope))
  const liftable = own.filter((halt) => mayLift(session, halt, departmentId))
  const { who, has, it } = wordsOf(scope, name)

  const asked = act.variables?.body.halted
  const does = asked ? 'parado' : 'puesto en marcha'
  /** It did not come back well. But if it is as it was asked to be, it had arrived. */
  const failure: ReactNode = act.error && own.length > 0 !== asked && (
    <UnsentAbout
      key={`${asked} ${act.submittedAt}`}
      error={act.error}
      about={haltsQuery}
      failed={`${capital(who)} no ${has} ${does}`}
      unsure={`No se sabe si ${who} ${has} ${does}`}
      never={`${capital(who)} no ${has} ${does}`}
      look="Mirar cómo está"
    >
      Míralo, o vuelve a hacerlo: dos veces es lo mismo que una.
    </UnsentAbout>
  )
  return {
    /** Undefined until it is known, and then there is nothing to offer. */
    own: halts && own,
    mayStop: halts !== undefined && own.length === 0 && can(session, 'agents.halt', departmentId),
    mayStart: liftable.length > 0,
    isBusy: act.isPending,
    stop: (reason: string | null, onDone?: () => void) =>
      act.mutate({ body: { scope, halted: true, reason } }, { onSuccess: () => onDone?.() }),
    askToStart: () => setAsking(true),
    failure,
    question: isAsking && (
      <Confirm
        title={`¿Poner en marcha a ${who}?`}
        yes={`Poner${it} en marcha`}
        no={`Dejar${it} parado${it === 'lo' ? '' : 's'}`}
        busy={act.isPending && `Poniéndo${it} en marcha…`}
        onNo={() => setAsking(false)}
        onYes={() =>
          act.mutate(
            { body: { scope, halted: false, reason: null } },
            { onSettled: () => setAsking(false) },
          )
        }
      >
        <WhatGoesOn {...afterLifting(halts ?? [], liftable)} />
      </Confirm>
    ),
  }
}

const namesOf = (agents: readonly AgentLive[]) => agents.map(({ name }) => name).join(', ')

/** Before it happens: what each one had half way goes on by itself, and nobody presses anything else. */
function WhatGoesOn({ goOn, stay }: ReturnType<typeof afterLifting>) {
  const agents = useOffice().snapshot?.agents ?? []
  const named = (ids: readonly string[]) => agents.filter(({ agentId }) => ids.includes(agentId))
  const [going, staying] = [named(goOn), named(stay)]
  const isIdle = ({ state, detail }: AgentLive) => state === 'idle' && !detail
  const busy = going.filter((agent) => !isIdle(agent))
  const idle = going.filter(isIdle)
  return (
    <div className="space-y-3">
      {busy.length > 0 && (
        <div>
          <p>
            {busy.length === 1 ? 'Sigue' : 'Siguen'} por donde iba{busy.length === 1 ? '' : 'n'}:
          </p>
          <ul className="list-disc pl-5">
            {busy.map(({ agentId, name, detail }) => (
              <li key={agentId} className="wrap-break-word">
                {name}
                {detail && `, con «${detail}»`}
              </li>
            ))}
          </ul>
        </div>
      )}
      {idle.length > 0 && (
        <p>
          No tenía{idle.length === 1 ? '' : 'n'} nada a medias: {namesOf(idle)}.
        </p>
      )}
      {going.length === 0 && <p>Nadie va a seguir todavía.</p>}
      {staying.length > 0 && (
        <p>Siguen parados, porque alguien los ha parado aparte: {namesOf(staying)}.</p>
      )}
    </div>
  )
}
