import { type PlanSubject, roomAreaSquareMeters } from '@office/contracts'
import { type AgentLive, can } from '@office/contracts/api'
import { pieceSpec } from '@office/scene/catalog'
import { type StatusKey, statusOf } from '@office/scene/status'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { read } from '../api/queries.ts'
import { ApprovalLink } from '../approvals/links.tsx'
import { titleOf } from '../approvals/words.ts'
import { area, meters, size } from '../format.ts'
import { canSomewhere, useSession } from '../frame/session.ts'
import { HaltOfAgent, HaltOfDepartment } from '../halts/HaltOf.tsx'
import { cx, Fact, Facts, Pending, WHOLE_ROW } from '../ui/index.ts'
import { AgentMark } from '../waiting/AgentMark.tsx'
import { atDesk, useWaiting } from '../waiting/useWaiting.ts'
import { addressOf, WaitingList } from '../waiting/Waiting.tsx'
import { TaskLink } from '../work/links.tsx'
import type { Found } from './find.ts'
import { KeyPlan } from './KeyPlan.tsx'
import { AgentName, DepartmentName, Part, PlaceText, ROOM_KINDS, ThingLink } from './parts.tsx'
import { agentsIn, byName, nameOf, type Office, seatsIn, usersOf } from './places.ts'

interface SheetProps<Type extends Found['type'] = Found['type']> {
  found: Extract<Found, { type: Type }>
  office: Office
}

/** What an agent, a person, a room or an object is, for whoever has just opened it. */
export function Sheet({ found, office }: SheetProps) {
  switch (found.type) {
    case 'agent':
      return <AgentSheet found={found} office={office} />
    case 'person':
      return <PersonSheet found={found} office={office} />
    case 'room':
      return <RoomSheet found={found} office={office} />
    case 'object':
      return <ObjectSheet found={found} office={office} />
  }
}

/**
 * What each state means for whoever has never seen an agent, and whether somebody has to do something
 * about it.
 */
const MEANS: Record<StatusKey, string> = {
  // Not that nothing is pending: it may have asked something and be waiting for the answer.
  idle: 'Ahora no está haciendo nada.',
  working: 'Está con una tarea.',
  waiting_approval: 'Quiere hacer algo y no lo hará hasta que una persona lo apruebe.',
  waiting_person: 'No sigue con esto hasta que una persona le conteste.',
  stuck: 'No consigue avanzar. Alguien tiene que mirar qué le pasa.',
  budget_stopped: 'Ha gastado todo lo que podía. No sigue hasta que tenga más presupuesto.',
  done: 'Ha terminado lo que tenía que hacer.',
  halted: 'Una persona lo ha parado. No hace nada hasta que lo vuelvan a poner en marcha.',
}
const SLOW = 'Tarda más de lo normal, pero sigue avanzando.'
/**
 * Since when it is so is not here, whatever it is doing. What is waiting for somebody would say how long they have
 * gone without answering; and what has started again right after they answered, next to when its task was asked
 * for, how long they took (section 12).
 */
function AgentSheet({ found: { agent, place, how }, office }: SheetProps<'agent'>) {
  const { key, slow } = statusOf(agent)
  const session = useSession()
  return (
    <>
      <div className="space-y-1">
        <AgentMark agent={agent} className="text-lg" />
        {agent.detail && <p>{agent.detail}</p>}
        <p className="text-soft">{slow ? SLOW : MEANS[key]}</p>
      </div>
      <Asks agent={agent} />
      <HaltOfAgent agent={agent} />
      <Facts>
        {/* The server only says which one it is to whoever can read it. */}
        {agent.taskId && !(agent.orchestrator && key === 'waiting_person') && (
          <Fact name="Tarea">
            <TaskOf taskId={agent.taskId} />
          </Fact>
        )}
        {office.plan !== undefined && (
          <Fact name="Dónde está">
            <PlaceText place={place} how={how} />
          </Fact>
        )}
        <Fact name="Departamento">
          <DepartmentName id={agent.departmentId} />
          {agent.orchestrator && (
            <span className="block text-sm text-soft">Reparte el trabajo entre los demás.</span>
          )}
        </Fact>
      </Facts>
      {place && <KeyPlan place={place} />}
      <Pending phase={3}>
        {can(session, 'agents.chat', agent.departmentId)
          ? 'Ver qué puede hacer, y hablar con él.'
          : 'Ver qué puede hacer.'}
      </Pending>
    </>
  )
}

function TaskOf({ taskId }: { taskId: string }) {
  const { data, error } = useQuery(read('getTask', { params: { taskId } }))
  return (
    <TaskLink taskId={taskId} isBeside>
      {(!error && data?.task.title) || 'Ver la tarea'}
    </TaskLink>
  )
}

/** What it asks of whoever is looking, and then what it asks of others when they can read it. */
function Asks({ agent }: { agent: AgentLive }) {
  const { items } = useWaiting()
  const own = atDesk(items, agent.agentId)
  return (
    <>
      {own.length > 0 && (
        <section data-mine>
          <h3 className="lettering-label text-pencil text-sm">Te espera a ti</h3>
          <WaitingList items={own} className="mt-1">
            {(item, title) => (
              <Link
                to="."
                search={(now) => ({ ...now, ver: addressOf(item) })}
                className={cx('text-mat underline-offset-4 hover:underline', WHOLE_ROW)}
              >
                {title}
              </Link>
            )}
          </WaitingList>
        </section>
      )}
      {agent.orchestrator && <Unanswered hides={own.map(({ taskId }) => taskId)} />}
      {agent.state === 'waiting_approval' && (
        <AskedOthers agentId={agent.agentId} hides={own.map(({ id }) => id)} />
      )}
    </>
  )
}

/** What it asks permission for and somebody else has to decide, of what whoever is looking can read. */
function AskedOthers({ agentId, hides }: { agentId: string; hides: readonly string[] }) {
  const { data } = useQuery(read('listApprovals', { query: { agentId } }))
  const approvals = data?.approvals.filter(({ id }) => !hides.includes(id)) ?? []
  if (approvals.length === 0) return null
  return (
    <Part title="Ha pedido permiso para" none="">
      {approvals.map((approval) => (
        <li key={approval.id} className="wrap-break-word relative py-3">
          <ApprovalLink
            approvalId={approval.id}
            isBeside
            className={cx('text-mat underline-offset-4 hover:underline', WHOLE_ROW)}
          >
            {titleOf(approval)}
          </ApprovalLink>
        </li>
      ))}
    </Part>
  )
}

/** What the orchestrator has asked and nobody has answered, of what whoever is looking can read. */
function Unanswered({ hides }: { hides: readonly (string | null)[] }) {
  const session = useSession()
  const canRead = canSomewhere(session, 'work.read') || can(session, 'tasks.request')
  const { data } = useQuery({
    ...read('listTasks', { query: { status: 'waiting_person', limit: 20 } }),
    enabled: canRead,
  })
  const tasks = data?.tasks.filter(({ id }) => !hides.includes(id)) ?? []
  if (tasks.length === 0) return null
  return (
    <Part title="Ha preguntado, y espera respuesta" none="">
      {tasks.map(({ id, title }) => (
        <li key={id} className="wrap-break-word relative py-3">
          <TaskLink taskId={id} isBeside fills>
            {title}
          </TaskLink>
        </li>
      ))}
    </Part>
  )
}

function PersonSheet({ found: { person, place }, office }: SheetProps<'person'>) {
  return (
    <>
      <Facts>
        <Fact name="Puesto">{person.jobTitle ?? 'Sin indicar'}</Fact>
        <Fact name="Departamento">
          <DepartmentName id={person.departmentId} />
        </Fact>
        {office.plan !== undefined && (
          <Fact name="Su mesa">
            <PlaceText place={place} />
          </Fact>
        )}
      </Facts>
      {place && <KeyPlan place={place} />}
      <Pending phase={2}>
        De qué se encarga. Es lo que mira el orquestador para saber a quién pasarle cada cosa.
      </Pending>
    </>
  )
}

function RoomSheet({ found: { room, floor, place }, office }: SheetProps<'room'>) {
  const agents = agentsIn(room, office)
  const seats = seatsIn(floor, room)
    .map((who) => ({ who, name: nameOf(who, office.snapshot) }))
    .filter((seat): seat is { who: PlanSubject; name: string } => seat.name !== undefined)
    .sort(byName)
  return (
    <>
      <Facts>
        <Fact name="Para qué es">{ROOM_KINDS[room.kind]}</Fact>
        {room.kind === 'department' && (
          <Fact name="Departamento">
            <DepartmentName id={room.departmentId} />
          </Fact>
        )}
        <Fact name="Superficie">{area(roomAreaSquareMeters(room))}</Fact>
        {(office.plan?.floors.length ?? 0) > 1 && <Fact name="Planta">{floor.name}</Fact>}
      </Facts>
      {room.kind === 'department' &&
        room.departmentId &&
        office.snapshot.agents.some(({ departmentId }) => departmentId === room.departmentId) && (
          <HaltOfDepartment id={room.departmentId} />
        )}
      {place && <KeyPlan place={place} />}
      <Part title="Agentes que están ahora" none="Ninguno.">
        {agents.map((agent) => (
          <li key={agent.agentId} className="relative py-3">
            <AgentName agent={agent} />
            <AgentMark agent={agent} className="ml-5" />
          </li>
        ))}
      </Part>
      <Part title="Quién tiene aquí su mesa" none="Nadie todavía.">
        {seats.map(({ who, name }) => (
          <li key={`${who.type}:${who.id}`} className="relative py-3">
            <ThingLink thing={who} fills>
              {name}
            </ThingLink>
            {who.type === 'agent' && <span className="text-soft">, agente</span>}
          </li>
        ))}
      </Part>
    </>
  )
}

function ObjectSheet({ found: { object, place, isDevice }, office }: SheetProps<'object'>) {
  const size3 = object && pieceSpec(object.piece)?.size
  const users = object && place ? usersOf(place.floor, object) : []
  return (
    <>
      <Facts>
        {size3 && (
          <Fact name="Medidas">
            {size(size3.w, size3.d)}
            <span className="block text-sm text-soft">{meters(size3.h)} de alto</span>
          </Fact>
        )}
        {office.plan !== undefined && (
          <Fact name="Dónde está">
            <PlaceText place={place} />
          </Fact>
        )}
        {users.length > 0 && (
          <Fact name={object && object.elevationMeters > 0 ? 'En la mesa de' : 'De quién es'}>
            <ul>
              {users.map((who) => (
                <li key={`${who.type}:${who.id}`}>
                  <ThingLink thing={who}>{nameOf(who, office.snapshot) ?? 'Alguien'}</ThingLink>
                </li>
              ))}
            </ul>
          </Fact>
        )}
      </Facts>
      {place && <KeyPlan place={place} />}
      {isDevice && (
        <Pending phase={6}>Qué lleva dentro, qué programas tiene, quién lo usa y para qué.</Pending>
      )}
    </>
  )
}
