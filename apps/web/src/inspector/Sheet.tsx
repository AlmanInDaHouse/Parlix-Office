import { type PlanSubject, roomAreaSquareMeters } from '@office/contracts'
import { pieceSpec } from '@office/scene/catalog'
import { type StatusKey, statusOf } from '@office/scene/status'
import { area, meters, since, size } from '../format.ts'
import { AgentStatus, Fact, Facts, Pending } from '../ui/index.ts'
import type { Found } from './find.ts'
import { KeyPlan } from './KeyPlan.tsx'
import {
  AgentName,
  byName,
  DepartmentName,
  Part,
  PlaceText,
  ROOM_KINDS,
  ThingLink,
} from './parts.tsx'
import { agentsIn, nameOf, type Office, seatsIn, usersOf } from './places.ts'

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
  idle: 'No tiene nada pendiente.',
  working: 'Está con una tarea.',
  waiting_approval: 'Quiere hacer algo y no lo hará hasta que una persona lo apruebe.',
  waiting_person: 'Ha dejado algo a una persona y espera su respuesta.',
  stuck: 'No consigue avanzar. Alguien tiene que mirar qué le pasa.',
  budget_stopped: 'Ha gastado todo lo que podía. No sigue hasta que tenga más presupuesto.',
  done: 'Ha terminado lo que tenía que hacer.',
  halted: 'Una persona lo ha parado. No hace nada hasta que lo vuelvan a poner en marcha.',
}
const SLOW = 'Tarda más de lo normal, pero sigue avanzando.'
/** Since when these are so is how long somebody has gone without answering (section 12). */
const HAS_NO_SINCE: readonly StatusKey[] = ['waiting_approval', 'waiting_person', 'halted']

function AgentSheet({ found: { agent, place, how }, office }: SheetProps<'agent'>) {
  const { key } = statusOf(agent)
  return (
    <>
      <div className="space-y-1">
        <AgentStatus agent={agent} className="text-lg" />
        {!HAS_NO_SINCE.includes(key) && <p className="text-soft">Desde {since(agent.since)}</p>}
        {agent.detail && <p>{agent.detail}</p>}
        <p className="text-soft">{agent.slow && !agent.halted ? SLOW : MEANS[key]}</p>
      </div>
      <Facts>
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
      <Pending phase={3}>Su tarea, lo que tiene permiso para hacer y hablar con él.</Pending>
    </>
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
    .sort((a, b) => byName(a.name, b.name))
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
      {place && <KeyPlan place={place} />}
      <Part title="Agentes que están ahora" none="Ninguno.">
        {agents.map((agent) => (
          <li key={agent.agentId} className="relative py-2.5">
            <AgentName agent={agent} />
            <AgentStatus agent={agent} className="ml-5" />
          </li>
        ))}
      </Part>
      <Part title="Quién tiene aquí su mesa" none="Nadie todavía.">
        {seats.map(({ who, name }) => (
          <li key={`${who.type}:${who.id}`} className="relative py-2.5">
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
