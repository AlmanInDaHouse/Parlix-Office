import { Link } from '@tanstack/react-router'
import { useCallback, useState } from 'react'
import { buttonLook, Failure, Loading, SidePanel } from '../ui/index.ts'
import { Hidden } from './Hidden.tsx'
import { TaskView } from './TaskView.tsx'
import { useTask } from './useTask.ts'

/** A task next to the office, to the list or to the chart, where the same can be done with it. */
export function TaskPanel({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const { detail, isHidden, failure } = useTask(taskId)
  const [isWriting, setWriting] = useState(false)
  const onWriting = useCallback((is: boolean) => setWriting(is), [])
  return (
    <SidePanel
      kind="Tarea"
      title={isHidden ? 'No puedes ver esta tarea' : (detail?.task.title ?? 'Una tarea')}
      onClose={onClose}
      isUnsaved={isWriting}
      footer={
        detail && (
          <Link to="/tareas/$taskId" params={{ taskId }} className={buttonLook()}>
            Abrir la tarea
          </Link>
        )
      }
    >
      {detail && <TaskView detail={detail} isBeside onWriting={onWriting} />}
      {isHidden && <Hidden what="task" />}
      {failure && <Failure {...failure} title="La tarea no se ha podido cargar" />}
      {!detail && !isHidden && !failure && <Loading>Buscando la tarea…</Loading>}
    </SidePanel>
  )
}
