import { can, type TaskCard, type TaskStatus } from '@office/contracts/api'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { TasksSearch } from '../address.ts'
import { PageTitle } from '../frame/PageTitle.tsx'
import { type OpenSession, useSession } from '../frame/session.ts'
import { DepartmentName } from '../inspector/parts.tsx'
import { useOffice } from '../inspector/useOffice.ts'
import {
  announce,
  Button,
  Choice,
  type Column,
  cx,
  Failure,
  Loading,
  SelectField,
  Table,
} from '../ui/index.ts'
import { Ask } from '../work/Ask.tsx'
import { TaskLink } from '../work/links.tsx'
import { Simulated } from '../work/Simulated.tsx'
import { waitsForMe } from '../work/say.ts'
import { TaskMark } from '../work/TaskMark.tsx'
import { askedAt } from '../work/useTask.ts'
import { useTasks, viewOf } from '../work/useTasks.ts'
import { isClosed, statesIn, TASK_STATUS } from '../work/words.ts'

/** Asking for something, and all that has been asked for, of what whoever is looking can read. */
export default function TasksPage() {
  const session = useSession()
  const navigate = useNavigate()
  const canAsk = can(session, 'tasks.request')
  const { cuales, estado, departamento, agente } = useSearch({ strict: false })
  return (
    <div className="h-full space-y-6 overflow-y-auto bg-card p-6 lg:p-10">
      <PageTitle>Tareas</PageTitle>
      <div className={cx('grid gap-x-12 gap-y-10', canAsk && 'lg:grid-cols-[19rem_minmax(0,1fr)]')}>
        {canAsk ? (
          <div className="space-y-4">
            <Ask
              isByAll={cuales === 'todas' && !(estado || departamento || agente)}
              onAsked={({ id }) => void navigate({ to: '/tareas/$taskId', params: { taskId: id } })}
            />
            <Simulated />
          </div>
        ) : (
          <div className="max-w-prose space-y-4">
            <p className="text-soft">
              Encargar trabajo al orquestador lo hacen quienes administran la empresa y quienes
              llevan un departamento.
            </p>
            <Simulated />
          </div>
        )}
        <Tasks session={session} canAsk={canAsk} />
      </div>
    </div>
  )
}

const WHICH = [
  { value: 'abiertas', label: 'Abiertas' },
  { value: 'cerradas', label: 'Cerradas' },
  { value: 'todas', label: 'Todas' },
] as const

function Tasks({ session, canAsk }: { session: OpenSession; canAsk: boolean }) {
  const { cuales, estado, departamento, agente } = useSearch({ strict: false })
  const search: TasksSearch = {
    cuales,
    estado: estado as TaskStatus | undefined,
    departamento,
    agente,
  }
  const navigate = useNavigate()
  // As in the list of the office: going back leaves the page, and does not undo one filter after another.
  const filter = (change: TasksSearch) =>
    void navigate({ to: '.', search: (now) => ({ ...now, ...change }), replace: true })
  const { snapshot } = useOffice()
  const { tasks, filter: asked, isOld, failure, hasMore, isBringing, bringMore } = useTasks(search)
  const isNarrowed = Boolean(estado || departamento || agente)
  const [showsAll, setShowsAll] = useState(false)
  /** On a phone, the tasks come before the ways of looking for one. */
  const extra = showsAll || isNarrowed ? undefined : '@max-md:hidden'
  const isFiltered = Boolean(cuales || estado || departamento || agente)
  const none = isFiltered ? 'Ninguna tarea así.' : 'No hay ninguna tarea abierta.'
  useResultAloud(
    asked,
    !tasks || isOld
      ? null
      : tasks.length === 0
        ? none
        : `${tasks.length === 1 ? 'Una tarea' : `${tasks.length} tareas`}${hasMore ? ', y hay más' : ''}.`,
  )

  return (
    <div className="min-w-0 space-y-6">
      <div className="@container">
        <div className="grid gap-x-6 gap-y-4 @md:grid-cols-2 @3xl:grid-cols-4">
          <Choice
            label="Cuáles"
            options={WHICH}
            value={cuales ?? 'abiertas'}
            onChange={(next) => {
              const change = { cuales: next === 'abiertas' ? undefined : next }
              // One that has ended is not open: together they would leave an empty list for no reason.
              const fits = search.estado && statesIn(viewOf(change)).includes(search.estado)
              filter({ ...change, ...(!fits && { estado: undefined }) })
            }}
          />
          {!isNarrowed && (
            <div className="-mt-1 -ml-2 @md:hidden">
              <Button kind="quiet" aria-expanded={showsAll} onClick={() => setShowsAll(!showsAll)}>
                {showsAll ? 'Menos filtros' : 'Más filtros'}
              </Button>
            </div>
          )}
          <SelectField
            className={extra}
            label="Cómo va"
            value={estado ?? ''}
            onChange={({ target }) =>
              filter({ estado: (target.value || undefined) as TaskStatus | undefined })
            }
          >
            <option value="">De cualquier manera</option>
            {statesIn(viewOf(search)).map((status) => (
              <option key={status} value={status}>
                {TASK_STATUS[status].label}
              </option>
            ))}
          </SelectField>
          <SelectField
            className={extra}
            label="Departamento"
            value={departamento ?? ''}
            onChange={({ target }) => filter({ departamento: target.value || undefined })}
          >
            <option value="">Todos</option>
            {snapshot?.departments.map(({ departmentId, name }) => (
              <option key={departmentId} value={departmentId}>
                {name}
              </option>
            ))}
          </SelectField>
          <SelectField
            className={extra}
            label="Agente"
            value={agente ?? ''}
            onChange={({ target }) => filter({ agente: target.value || undefined })}
          >
            <option value="">Todos</option>
            {snapshot?.agents.map(({ agentId, name }) => (
              <option key={agentId} value={agentId}>
                {name}
              </option>
            ))}
          </SelectField>
        </div>
      </div>

      <WhatIsSeen session={session} />
      {failure && <Failure {...failure} title="Las tareas no se han podido cargar" />}
      {!tasks && !failure && <Loading>Buscando las tareas…</Loading>}
      {tasks && tasks.length > 0 && (
        <Table caption="Tareas" columns={columns(session)} rows={tasks} rowKey={({ id }) => id} />
      )}
      {tasks?.length === 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p>
            {none}
            {!isFiltered && canAsk && ' Pide algo y aparecerá aquí.'}
          </p>
          {isFiltered ? (
            <Button
              isSmall
              onClick={() =>
                filter({
                  cuales: undefined,
                  estado: undefined,
                  departamento: undefined,
                  agente: undefined,
                })
              }
            >
              Ver las abiertas
            </Button>
          ) : (
            <Button isSmall onClick={() => filter({ cuales: 'cerradas' })}>
              Ver las cerradas
            </Button>
          )}
        </div>
      )}
      {hasMore && (
        <Button busy={isBringing && 'Buscando más…'} onClick={bringMore}>
          Ver más tareas
        </Button>
      )}
    </div>
  )
}

/** Each filter once, when its answer has come. What changes while the work goes on is not told. */
function useResultAloud(filter: string, result: string | null) {
  const last = useRef(filter)
  useEffect(() => {
    if (result === null || last.current === filter) return
    last.current = filter
    announce(result)
  }, [filter, result])
}

/** Whoever does not see all of them has to know it, or would take these for all that there is. */
function WhatIsSeen({ session }: { session: OpenSession }) {
  const { snapshot } = useOffice()
  if (can(session, 'work.read')) return null
  const ids = session.grants.flatMap(({ permission, departmentIds }) =>
    permission === 'work.read' ? (departmentIds ?? []) : [],
  )
  const names = (snapshot?.departments ?? [])
    .filter(({ departmentId }) => ids.includes(departmentId))
    .map(({ name }) => name)
  return (
    <p className="text-sm text-soft">
      {names.length > 0
        ? `Aquí salen las que han pasado por ${list.format(names)} y las que has pedido tú.`
        : 'Aquí salen las que has pedido tú.'}
    </p>
  )
}
const list = new Intl.ListFormat('es-ES')

const columns = (session: OpenSession): Column<TaskCard>[] => [
  {
    key: 'title',
    title: 'Tarea',
    width: '36%',
    cell: (task) => {
      const asked = askedAt(task)
      return (
        <>
          <TaskLink taskId={task.id} isBeside={false} fills>
            {task.title}
          </TaskLink>
          <p className="text-sm text-soft">{asked ? `Pedida ${asked}` : 'Sale de otra tarea'}</p>
        </>
      )
    },
  },
  {
    key: 'status',
    title: 'Cómo va',
    width: '24%',
    cell: (task) => <State task={task} isMine={waitsForMe(session, task)} />,
  },
  {
    key: 'assignee',
    title: 'Quién la tiene',
    width: '20%',
    isExtra: true,
    cell: ({ assignee, status }) =>
      assignee?.label ??
      (isClosed(status) ? null : <span className="text-soft">Nadie todavía</span>),
  },
  {
    key: 'department',
    title: 'Departamento',
    width: '20%',
    isExtra: true,
    cell: ({ departmentIds }) => departmentIds.map((id) => <DepartmentName key={id} id={id} />),
  },
]

function State({ task, isMine }: { task: TaskCard; isMine: boolean }): ReactNode {
  return (
    // A stroke of the red pencil in the margin: what it says stays in line with all the others.
    <div
      data-mine={isMine || undefined}
      className="data-mine:-ml-2.5 data-mine:border-pencil data-mine:border-l-3 data-mine:pl-[7px]"
    >
      <TaskMark status={task.status} />
      {isMine && <p className="text-pencil text-sm">Te espera a ti</p>}
    </div>
  )
}
