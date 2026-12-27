import type { AgentLive } from '@office/contracts/api'
import { useQuery } from '@tanstack/react-query'
import { CatchBoundary, Link } from '@tanstack/react-router'
import { lazy, Suspense } from 'react'
import { read } from '../api/queries.ts'
import { PageTitle } from '../frame/PageTitle.tsx'
import { ReloadButton } from '../frame/Reload.tsx'
import { canSomewhere, useSession } from '../frame/session.ts'
import { useLive } from '../live/store.ts'
import {
  AgentStatus,
  Blank,
  buttonLook,
  Failure,
  Loading,
  Middle,
  Notice,
  Pending,
  SidePanel,
  WithPanel,
} from '../ui/index.ts'

// Three.js weighs more than the rest of the app together: it only loads when there is an office to draw.
const OfficeCanvas = lazy(() => import('../office3d/OfficeCanvas.tsx'))

const NOBODY: AgentLive[] = []

/** While its file comes and then while it is drawn: for a person it is one wait. */
const MOUNTING = <Loading className="p-6">Montando la oficina…</Loading>

export function OfficePage() {
  const { organization } = useSession()
  return (
    <>
      <PageTitle isHidden tab="Oficina">{`Oficina de ${organization.name}`}</PageTitle>
      <WithPanel
        panel={
          <SidePanel title="Agentes">
            <Pending phase={3}>Los agentes todavía no trabajan.</Pending>
            <Agents />
          </SidePanel>
        }
      >
        <Model />
      </WithPanel>
    </>
  )
}

function Model() {
  const agents = useLive((state) => state.snapshot?.agents) ?? NOBODY
  const canEdit = canSomewhere(useSession(), 'office.edit')
  const { data, error, isPending, refetch } = useQuery(read('getPlan'))
  if (isPending) return <Loading className="p-6">Buscando la planta…</Loading>
  if (error && !data) {
    return (
      <Middle>
        <Failure error={error} onRetry={() => void refetch()} />
      </Middle>
    )
  }
  if (!data?.current) {
    return (
      <Blank
        title="Todavía no hay planta"
        action={
          canEdit && (
            <Link to="/editor" className={buttonLook('primary')}>
              Dibujar la planta
            </Link>
          )
        }
      >
        Cuando esté dibujada, aquí verás la oficina con su gente y sus agentes.
      </Blank>
    )
  }
  return (
    <CatchBoundary getResetKey={() => data.current?.info.version ?? 0} errorComponent={NoModel}>
      <Suspense fallback={MOUNTING}>
        <OfficeCanvas plan={data.current.plan} agents={agents} loading={MOUNTING} />
      </Suspense>
    </CatchBoundary>
  )
}

/** Asked once it has failed, to say which of the two things has happened. */
const canDraw = () => document.createElement('canvas').getContext('webgl2') !== null

/**
 * This browser cannot draw in 3D, or a part of the office has not arrived: the file that draws it, or a
 * photograph of a material. It is only the office that is missing, and not the page.
 */
function NoModel() {
  const [title, whatToDo] = canDraw()
    ? ['La oficina no se ha podido dibujar', 'Puede que no haya llegado entera.']
    : ['Este navegador no puede dibujar en 3D', 'Prueba con otro, o actualiza este.']
  return (
    <Middle>
      <Notice
        tone="problem"
        isNews
        title={title}
        // All of the page: what has not arrived is remembered as failed for as long as the page lives.
        action={<ReloadButton />}
      >
        {whatToDo} Lo demás de la página sigue funcionando.
      </Notice>
    </Middle>
  )
}

function Agents() {
  const agents = useLive((state) => state.snapshot?.agents)
  if (!agents) return <Loading className="mt-6">Buscando a los agentes…</Loading>
  if (agents.length === 0) return <p className="mt-6">Todavía no hay ningún agente.</p>
  return (
    <ul className="mt-6 divide-y divide-line border-line border-y">
      {agents.map((agent) => (
        <AgentRow key={agent.agentId} agent={agent} />
      ))}
    </ul>
  )
}

function AgentRow({ agent }: { agent: AgentLive }) {
  return (
    <li className="flex gap-3 py-3" data-agent={agent.agentId} data-state={agent.state}>
      <span
        aria-hidden="true"
        className="mt-1.5 size-3 shrink-0 forced-color-adjust-none"
        style={{ background: agent.color }}
      />
      <div className="min-w-0">
        <p className="font-[560]">{agent.name}</p>
        <AgentStatus agent={agent} />
        {agent.detail && <p className="text-soft">{agent.detail}</p>}
      </div>
    </li>
  )
}
