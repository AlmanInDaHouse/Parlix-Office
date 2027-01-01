import type { OfficePlan } from '@office/contracts'
import { type AgentLive, can } from '@office/contracts/api'
import { CatchBoundary, Link, useNavigate, useSearch } from '@tanstack/react-router'
import { lazy, Suspense, useEffect, useMemo, useRef } from 'react'
import { readThing, type Thing, writeTask, writeThing } from '../address.ts'
import { PageTitle } from '../frame/PageTitle.tsx'
import { ReloadButton } from '../frame/Reload.tsx'
import { canSomewhere, useSession } from '../frame/session.ts'
import type { Found } from '../inspector/find.ts'
import { AgentName } from '../inspector/parts.tsx'
import { useInspector } from '../inspector/useInspector.tsx'
import { useOffice } from '../inspector/useOffice.ts'
import {
  Blank,
  buttonLook,
  Choice,
  Failure,
  Loading,
  Middle,
  Notice,
  SidePanel,
  WithPanel,
} from '../ui/index.ts'
import { AgentMark } from '../waiting/AgentMark.tsx'
import { Ask } from '../work/Ask.tsx'
import { Simulated } from '../work/Simulated.tsx'

// Three.js weighs more than the rest of the app together: it only loads when there is an office to draw.
const OfficeCanvas = lazy(() => import('../office3d/OfficeCanvas.tsx'))

const NOBODY: AgentLive[] = []

/** While its file comes and then while it is drawn: for a person it is one wait. */
const MOUNTING = <Loading className="px-6 pt-20">Montando la oficina…</Loading>

export function OfficePage() {
  const session = useSession()
  const { organization } = session
  const navigate = useNavigate()
  const { panel, gone, found, taskId, desk, show } = useInspector()
  return (
    <>
      <PageTitle isHidden tab="Oficina">{`Oficina de ${organization.name}`}</PageTitle>
      <WithPanel
        panel={
          <>
            {/* It is still there under what is open: on closing, one is where one was. */}
            <div hidden={panel !== null} className="h-full">
              <SidePanel title={can(session, 'tasks.request') ? 'Pedir algo' : 'Agentes'}>
                {gone}
                {can(session, 'tasks.request') && (
                  <div className="mb-2 space-y-4">
                    <Ask
                      onAsked={({ id }) =>
                        // Next to the office: what has been asked for starts moving right there.
                        void navigate({
                          to: '.',
                          search: (now) => ({ ...now, ver: writeTask(id) }),
                        })
                      }
                    />
                    <Simulated />
                    <h3 className="lettering-title pt-4">Agentes</h3>
                  </div>
                )}
                <Agents />
              </SidePanel>
            </div>
            {panel}
          </>
        }
      >
        <Model found={found} taskId={taskId} desk={desk} onSelect={show} />
      </WithPanel>
    </>
  )
}

interface Shown {
  /** What is open next to it. */
  found: Found | null
  taskId: string | null
  /** The desk that asks for what is open. */
  desk: Found | null
  onSelect: (thing: Thing | null) => void
}

function Model({ found, taskId, desk, onSelect }: Shown) {
  const canEdit = canSomewhere(useSession(), 'office.edit')
  const { snapshot, plan, version, failure } = useOffice()
  if (failure) {
    return (
      <Middle>
        <Failure {...failure} />
      </Middle>
    )
  }
  if (plan === undefined) return <Loading className="p-6">Buscando la planta…</Loading>
  if (plan === null) {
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
    <CatchBoundary getResetKey={() => version ?? 0} errorComponent={NoModel}>
      <Suspense fallback={MOUNTING}>
        <Drawing
          plan={plan}
          agents={snapshot?.agents ?? NOBODY}
          found={found}
          taskId={taskId}
          desk={desk}
          onSelect={onSelect}
        />
      </Suspense>
    </CatchBoundary>
  )
}

function Drawing({
  plan,
  agents,
  found,
  taskId,
  desk,
  onSelect,
}: Shown & { plan: OfficePlan; agents: AgentLive[] }) {
  const { ver, vista } = useSearch({ strict: false })
  const navigate = useNavigate()
  const open = found && writeThing(found.thing)
  const shown = found ?? desk
  const marks = shown && writeThing(shown.thing)
  const selected = useMemo(() => readThing(marks), [marks])
  // What is pressed in the office is already in sight. The camera only goes to what comes from outside
  // of it: from a list, from the panel or from an address.
  const pressed = useRef<string | null>(null)
  const focus = useMemo(
    () => (selected && pressed.current !== writeThing(selected) ? selected : null),
    [selected],
  )
  useEffect(() => {
    if (selected) pressed.current = null
  }, [selected])

  // With a task open, whoever has it is marked, and the mark goes from one to another with the work. The
  // camera stays: it would be moving all the time without anybody having asked for it.
  const having = agents.filter((agent) => taskId !== null && agent.taskId === taskId)
  // The orchestrator stays next to whoever it has taken it to, and it is not the one who is doing it.
  const worker = (
    having.find(({ state, orchestrator }) => state === 'working' && !orchestrator) ??
    having.find(({ state }) => state === 'working') ??
    having[0]
  )?.agentId
  const marked = useMemo(
    () => selected ?? (worker ? ({ type: 'agent', id: worker } as const) : null),
    [selected, worker],
  )

  return (
    <div className="relative h-full">
      <Link
        to="/lista"
        search={{ ver }}
        className="absolute top-3 left-3 z-20 rounded-sheet bg-mat px-4 py-2 text-on-mat not-focus:sr-only lg:top-6 lg:left-6"
      >
        Ver esto mismo en una lista
      </Link>
      <Choice
        label="Vista"
        hidesLabel
        options={[
          { value: 'maqueta', label: 'Maqueta' },
          { value: 'planta', label: 'Planta' },
        ]}
        value={vista ?? 'maqueta'}
        // It is the same office seen in another way: going back does not have to undo it.
        onChange={(next) =>
          void navigate({
            to: '.',
            search: (now) => ({ ...now, vista: next === 'planta' ? next : undefined }),
            replace: true,
          })
        }
        // On a phone, under what is chosen: its bubble goes over it, and there is little room.
        className="absolute bottom-3 left-3 z-10 rounded-sheet bg-card shadow-float lg:top-6 lg:bottom-auto lg:left-6"
      />
      <OfficeCanvas
        plan={plan}
        floorId={shown?.place?.floor.id}
        view={vista === 'planta' ? 'top' : 'isometric'}
        agents={agents}
        selected={marked}
        focus={focus}
        onSelect={(selection) => {
          const thing = selection && writeThing(selection)
          pressed.current = thing === open ? null : thing
          onSelect(selection)
        }}
        loading={MOUNTING}
      />
    </div>
  )
}

/** Asked once it has failed, to say which of the two things has happened. */
const canDraw = () => document.createElement('canvas').getContext('webgl2') !== null

/**
 * This browser cannot draw in 3D, or a part of the office has not arrived: the file that draws it, or a
 * photograph of a material. It is only the drawing that is missing: the same office is in the list.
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
        action={
          <>
            {/* All of the page: what has not arrived is remembered as failed for as long as it lives. */}
            <ReloadButton />
            <Link to="/lista" className={buttonLook()}>
              Ver la lista
            </Link>
          </>
        }
      >
        {whatToDo} En la lista está lo mismo, sin dibujo.
      </Notice>
    </Middle>
  )
}

function Agents() {
  const agents = useOffice().snapshot?.agents
  if (!agents) return <Loading className="mt-6">Buscando a los agentes…</Loading>
  if (agents.length === 0) return <p className="mt-6">Todavía no hay ningún agente.</p>
  return (
    <ul className="divide-y divide-line border-line border-y">
      {agents.map((agent) => (
        <li
          key={agent.agentId}
          data-agent={agent.agentId}
          data-state={agent.state}
          className="relative py-3"
        >
          <AgentName agent={agent} />
          <div className="pl-5">
            <AgentMark agent={agent} />
            {agent.detail && <p className="text-soft">{agent.detail}</p>}
          </div>
        </li>
      ))}
    </ul>
  )
}
