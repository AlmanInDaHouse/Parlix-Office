import type { AgentLive, Session } from '@office/contracts/api'
import { STATUS, statusOf } from '@office/scene/status'
import { useQuery } from '@tanstack/react-query'
import { lazy, Suspense } from 'react'
import { isRefusal } from '../api/client.ts'
import { read } from '../api/queries.ts'
import { useLive } from '../live/store.ts'
import { useLiveOffice } from '../live/useLiveOffice.ts'
import { SignedOut } from './SignedOut.tsx'

// Three.js weighs more than the rest of the app together: it only loads when there is an office to draw.
const OfficeCanvas = lazy(() => import('../office3d/OfficeCanvas.tsx'))

const CONNECTION_LABEL = {
  connecting: 'Conectando…',
  live: 'En directo',
  reconnecting: 'Sin conexión, reintentando…',
  closed: 'Sin acceso',
}

export function OfficePage() {
  const { data: session, error } = useQuery(read('getSession'))
  if (isRefusal(error))
    return <SignedOut why={error.code === 'not_member' ? 'no-access' : 'signed-out'} />
  if (!session) return <p className="p-6 text-soft">{error?.message ?? 'Cargando…'}</p>
  if (!session.organization) return <SignedOut why="no-company" />
  return <Office session={session} name={session.organization.name} />
}

function Office({ session, name }: { session: Session; name: string }) {
  useLiveOffice()
  const { connection, snapshot, recent } = useLive()
  const plan = useQuery(read('getPlan'))
  const agents = snapshot?.agents ?? []
  if (connection === 'closed') return <SignedOut why="no-access" />

  return (
    <div className="grid h-full grid-cols-1 grid-rows-[auto_minmax(20rem,1fr)_auto] md:grid-cols-[minmax(0,1fr)_20rem] md:grid-rows-[auto_minmax(0,1fr)]">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-1 border-line border-b px-5 py-3 md:col-span-2">
        <h1 className="lettering-title text-lg">{name}</h1>
        <p role="status" data-connection={connection} className="text-soft text-sm">
          {CONNECTION_LABEL[connection]}
        </p>
        <p className="ml-auto text-soft text-sm">
          Los agentes todavía no trabajan: llega en la fase 3.
          {session.models === 'simulated' && ' Modelo simulado: falta la clave.'}
        </p>
      </header>

      <main className="relative min-w-0 overflow-hidden">
        {plan.data?.current ? (
          <Suspense fallback={<p className="p-6 text-soft">Montando la oficina…</p>}>
            <OfficeCanvas plan={plan.data.current.plan} agents={agents} />
          </Suspense>
        ) : (
          <p className="p-6 text-soft">
            {plan.error?.message ?? (plan.isPending ? 'Cargando…' : 'Todavía no hay planta.')}
          </p>
        )}
      </main>

      <aside className="overflow-y-auto border-line border-t bg-card p-6 md:border-t-0 md:border-l">
        <h2 className="lettering-title">Agentes</h2>
        <ul className="mt-2 divide-y divide-line">
          {agents.map((agent) => (
            <AgentRow key={agent.agentId} agent={agent} />
          ))}
        </ul>
        <h2 className="lettering-title mt-6">Últimos eventos</h2>
        <ol className="mt-2 space-y-1 text-soft text-sm">
          {recent.length === 0 && <li>Ninguno todavía. Prueba con «pnpm demo:pulse».</li>}
          {recent.slice(0, 12).map((event) => (
            <li key={event.seq}>
              #{event.seq} {event.type}
              {event.type === 'agent.state' && `: ${STATUS[event.data.state].label.toLowerCase()}`}
            </li>
          ))}
        </ol>
      </aside>
    </div>
  )
}

function AgentRow({ agent }: { agent: AgentLive }) {
  return (
    <li className="flex gap-3 py-2" data-agent={agent.agentId} data-state={agent.state}>
      <span className="mt-1 size-3 shrink-0 rounded-sm" style={{ background: agent.color }} />
      <span>
        <span className="block">{agent.name}</span>
        <span className="block text-soft text-sm">
          {statusOf(agent).label}
          {agent.detail && ` · ${agent.detail}`}
        </span>
      </span>
    </li>
  )
}
