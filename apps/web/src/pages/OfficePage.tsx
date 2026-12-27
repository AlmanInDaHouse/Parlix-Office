import type { AgentLive } from '@office/contracts/api'
import { useQuery } from '@tanstack/react-query'
import { CatchBoundary, Link } from '@tanstack/react-router'
import { lazy, Suspense } from 'react'
import { read } from '../api/queries.ts'
import { PageTitle } from '../frame/PageTitle.tsx'
import { canSomewhere, useSession } from '../frame/session.ts'
import { useLive } from '../live/store.ts'
import {
  AgentStatus,
  Blank,
  Button,
  buttonLook,
  Failure,
  Loading,
  Notice,
  Pending,
  SidePanel,
  WithPanel,
} from '../ui/index.ts'

// Three.js weighs more than the rest of the app together: it only loads when there is an office to draw.
const OfficeCanvas = lazy(() => import('../office3d/OfficeCanvas.tsx'))

const NOBODY: AgentLive[] = []

export function OfficePage() {
  const agents = useLive((state) => state.snapshot?.agents) ?? NOBODY
  return (
    <>
      <PageTitle isHidden>Oficina</PageTitle>
      <WithPanel
        panel={
          <SidePanel title="Agentes">
            <Pending phase={3}>Los agentes todavía no trabajan.</Pending>
            <ul className="mt-6 divide-y divide-line border-line border-y">
              {agents.map((agent) => (
                <AgentRow key={agent.agentId} agent={agent} />
              ))}
            </ul>
          </SidePanel>
        }
      >
        <Model agents={agents} />
      </WithPanel>
    </>
  )
}

function Model({ agents }: { agents: AgentLive[] }) {
  const canEdit = canSomewhere(useSession(), 'office.edit')
  const { data, error, isPending, refetch } = useQuery(read('getPlan'))
  if (isPending) return <Loading className="p-6">Buscando la planta…</Loading>
  if (error && !data) {
    return <Failure error={error} onRetry={() => void refetch()} className="m-6 max-w-md" />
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
      <Suspense fallback={<Loading className="p-6">Montando la oficina…</Loading>}>
        <OfficeCanvas plan={data.current.plan} agents={agents} />
      </Suspense>
    </CatchBoundary>
  )
}

/** The file that draws it has not arrived, or this browser cannot draw it. The panel is still there. */
function NoModel() {
  return (
    <Notice
      tone="problem"
      isNews
      title="La oficina no se ha podido dibujar"
      className="m-6 max-w-md"
      action={<Button onClick={() => window.location.reload()}>Volver a cargar</Button>}
    >
      Si sigue igual después de volver a cargar, puede que este navegador no admita el 3D.
    </Notice>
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
