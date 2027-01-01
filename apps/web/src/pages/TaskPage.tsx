import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { PageTitle } from '../frame/PageTitle.tsx'
import { buttonLook, Failure, Loading, WithPanel } from '../ui/index.ts'
import { Hidden } from '../work/Hidden.tsx'
import { Knew } from '../work/Knew.tsx'
import { TaskView } from '../work/TaskView.tsx'
import { useTask } from '../work/useTask.ts'

/** A whole task, with what each agent knew next to it. */
export default function TaskPage() {
  const { taskId = '' } = useParams({ strict: false })
  const { paso } = useSearch({ strict: false })
  const navigate = useNavigate()
  const { detail, isHidden, failure } = useTask(taskId)
  const step = detail?.steps.find(({ id }) => id === paso)
  return (
    <WithPanel
      covers
      isWide
      panel={
        detail &&
        paso && (
          <Knew
            key={paso}
            taskId={taskId}
            stepId={paso}
            stepTitle={step?.title}
            onClose={() =>
              void navigate({ to: '.', search: (now) => ({ ...now, paso: undefined }) })
            }
          />
        )
      }
    >
      <div className="h-full space-y-6 overflow-y-auto bg-card p-6 lg:p-10">
        <Link
          to="/tareas"
          className="text-mat underline-offset-4 hover:underline pointer-coarse:inline-block pointer-coarse:py-3"
        >
          Todas las tareas
        </Link>
        {detail && (
          <>
            {/* Its name changes while it is being planned, and it is still the same page. */}
            <PageTitle page={`task ${taskId}`}>{detail.task.title}</PageTitle>
            <TaskView key={taskId} detail={detail} />
          </>
        )}
        {isHidden && (
          <>
            <PageTitle page={`hidden ${taskId}`}>No puedes ver esta tarea</PageTitle>
            <Hidden what="task" />
            <Link to="/tareas" className={buttonLook()}>
              Ver las que puedes abrir
            </Link>
          </>
        )}
        {failure && <Failure {...failure} title="La tarea no se ha podido cargar" />}
        {!detail && !isHidden && !failure && <Loading>Buscando la tarea…</Loading>}
      </div>
    </WithPanel>
  )
}
