import { type Room, roomAreaSquareMeters } from '@office/contracts'
import type { AgentLive, PersonCard } from '@office/contracts/api'
import { STATUS, type StatusKey, statusOf } from '@office/scene/status'
import { useNavigate, useSearch } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { type ListSearch, NO_DEPARTMENT, writeThing } from '../address.ts'
import { area } from '../format.ts'
import { PageTitle } from '../frame/PageTitle.tsx'
import {
  AgentName,
  byName,
  DepartmentName,
  PlaceText,
  ROOM_KINDS,
  SeeInOffice,
  ThingLink,
} from '../inspector/parts.tsx'
import { type Office, seatOf, whereIs } from '../inspector/places.ts'
import { useInspector } from '../inspector/useInspector.tsx'
import { useOffice } from '../inspector/useOffice.ts'
import {
  AgentStatus,
  Button,
  type Column,
  Failure,
  Loading,
  SelectField,
  Table,
  WithPanel,
} from '../ui/index.ts'

/** The whole office without the drawing: the same data, live, and nothing less to do with it. */
export default function ListPage() {
  const { snapshot, plan, failure } = useOffice()
  const { panel, gone, found } = useInspector({ foot: SeeInOffice })
  const isReady = snapshot && (plan !== undefined || failure)
  return (
    <WithPanel panel={panel} covers>
      <div className="h-full space-y-6 overflow-y-auto p-6 lg:p-10">
        <PageTitle>Lista</PageTitle>
        {gone}
        {isReady ? (
          <Lists
            office={{ snapshot, plan }}
            current={found && writeThing(found.thing)}
            failure={failure && <Failure {...failure} title="La planta no se ha podido cargar" />}
          />
        ) : (
          <Loading>Buscando a quién hay en la oficina…</Loading>
        )}
      </div>
    </WithPanel>
  )
}

const STATES = Object.entries(STATUS) as [StatusKey, { label: string }][]

function Lists({
  office,
  current,
  failure,
}: {
  office: Office
  current: string | null
  /** In the place of all that is known from the plan, when it has not come. */
  failure: ReactNode
}) {
  const { snapshot, plan } = office
  const { departamento, estado } = useSearch({ strict: false })
  const navigate = useNavigate()
  // To change what is seen is not to go anywhere: going back leaves the list, and not the filter.
  const filter = (change: ListSearch) =>
    void navigate({ to: '.', search: (now) => ({ ...now, ...change }), replace: true })

  const { departments } = snapshot
  const isKnown =
    departamento === NO_DEPARTMENT ||
    departments.some(({ departmentId }) => departmentId === departamento)
  const department = isKnown ? departamento : undefined
  const isIn = ({ departmentId }: { departmentId: string | null }) =>
    !department || (departmentId ?? NO_DEPARTMENT) === department
  /** Because there is nothing yet, or because of what has been chosen. */
  const none = (yet: string, here: string, alone: string) =>
    !department ? yet : department === NO_DEPARTMENT ? alone : here

  const agents = snapshot.agents.filter(
    (agent) => isIn(agent) && (!estado || statusOf(agent).key === estado),
  )
  const people = snapshot.people.filter(isIn).sort((a, b) => byName(a.name, b.name))
  const rooms = (plan?.floors.flatMap((floor) => floor.rooms) ?? [])
    .filter(isIn)
    .sort((a, b) => byName(a.name, b.name))
  const isAlone = [...snapshot.agents, ...snapshot.people].some((who) => !who.departmentId)
  /** Without the plan nobody knows where anything is. */
  const known = <Row,>(columns: Column<Row>[]) =>
    failure ? columns.filter(({ key }) => key !== 'place') : columns

  return (
    <>
      <div className="grid max-w-xl gap-x-6 gap-y-4 sm:grid-cols-2">
        <SelectField
          label="Departamento"
          value={department ?? ''}
          onChange={({ target }) => filter({ departamento: target.value })}
        >
          <option value="">Todos</option>
          {[...departments]
            .sort((a, b) => byName(a.name, b.name))
            .map(({ departmentId, name }) => (
              <option key={departmentId} value={departmentId}>
                {name}
              </option>
            ))}
          {isAlone && <option value={NO_DEPARTMENT}>Sin departamento</option>}
        </SelectField>
        <SelectField
          label="Estado de los agentes"
          value={estado ?? ''}
          onChange={({ target }) => filter({ estado: (target.value || undefined) as StatusKey })}
        >
          <option value="">Todos</option>
          {STATES.map(([key, { label }]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </SelectField>
      </div>

      {estado && (
        <p className="max-w-xl text-soft">
          Solo salen los agentes: ni las personas ni las salas tienen estado.{' '}
          <Button kind="quiet" isSmall onClick={() => filter({ estado: undefined })}>
            Verlo todo
          </Button>
        </p>
      )}
      <Section
        title="Agentes"
        columns={known(agentColumns(office))}
        rows={agents}
        rowKey={({ agentId }) => writeThing({ type: 'agent', id: agentId })}
        current={current}
        none={
          estado
            ? 'Ningún agente está así ahora.'
            : none(
                'Todavía no hay ningún agente.',
                'Este departamento no tiene agentes.',
                'Todos los agentes tienen departamento.',
              )
        }
      />
      {!estado && (
        <>
          <Section
            title="Personas"
            columns={known(personColumns(office))}
            rows={people}
            rowKey={({ personId }) => writeThing({ type: 'person', id: personId })}
            current={current}
            none={none(
              'Todavía no hay fichas de personas.',
              'Este departamento no tiene a nadie.',
              'Todas las personas tienen departamento.',
            )}
          />
          {failure ?? (
            <Section
              title="Salas"
              columns={roomColumns}
              rows={rooms}
              rowKey={({ id }) => writeThing({ type: 'room', id })}
              current={current}
              none={
                plan
                  ? none(
                      'La planta todavía no tiene salas.',
                      'Este departamento no tiene sala en la planta.',
                      'Todas las salas son de un departamento.',
                    )
                  : 'Todavía no hay planta.'
              }
            />
          )}
        </>
      )}
    </>
  )
}

function Section<Row>({
  title,
  none,
  rows,
  ...table
}: {
  title: string
  /** What to say when there are no rows. */
  none: string
  columns: Column<Row>[]
  rows: Row[]
  rowKey: (row: Row) => string
  current: string | null
}) {
  return (
    <section>
      <h2 className="lettering-title text-lg">{title}</h2>
      {rows.length > 0 ? (
        <Table caption={title} rows={rows} {...table} />
      ) : (
        <p className="mt-2 text-soft">{none}</p>
      )}
    </section>
  )
}

const agentColumns = (office: Office): Column<AgentLive>[] => [
  { key: 'name', title: 'Agente', cell: (agent) => <AgentName agent={agent} /> },
  {
    key: 'state',
    title: 'Estado',
    cell: (agent) => (
      <>
        <AgentStatus agent={agent} />
        {agent.detail && <p className="text-sm text-soft">{agent.detail}</p>}
      </>
    ),
  },
  {
    key: 'place',
    title: 'Dónde está',
    cell: (agent) => <PlaceText {...whereIs(agent, office)} />,
    isExtra: true,
  },
  {
    key: 'department',
    title: 'Departamento',
    cell: ({ departmentId }) => <DepartmentName id={departmentId} />,
    isExtra: true,
  },
]

const personColumns = ({ plan }: Office): Column<PersonCard>[] => [
  {
    key: 'name',
    title: 'Persona',
    cell: ({ personId, name }) => (
      <ThingLink thing={{ type: 'person', id: personId }} fills>
        {name}
      </ThingLink>
    ),
  },
  { key: 'job', title: 'Puesto', cell: ({ jobTitle }) => jobTitle },
  {
    key: 'place',
    title: 'Su mesa',
    cell: ({ personId }) => <PlaceText place={seatOf(plan, 'person', personId)} />,
    isExtra: true,
  },
  {
    key: 'department',
    title: 'Departamento',
    cell: ({ departmentId }) => <DepartmentName id={departmentId} />,
    isExtra: true,
  },
]

const roomColumns: Column<Room>[] = [
  {
    key: 'name',
    title: 'Sala',
    cell: ({ id, name }) => (
      <ThingLink thing={{ type: 'room', id }} fills>
        {name}
      </ThingLink>
    ),
  },
  { key: 'kind', title: 'Para qué es', cell: ({ kind }) => ROOM_KINDS[kind] },
  {
    key: 'department',
    title: 'Departamento',
    cell: ({ kind, departmentId }) => kind === 'department' && <DepartmentName id={departmentId} />,
    isExtra: true,
  },
  {
    key: 'area',
    title: 'Superficie',
    cell: (room) => area(roomAreaSquareMeters(room)),
    isNumber: true,
  },
]
