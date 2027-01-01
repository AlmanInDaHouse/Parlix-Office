import type { TaskCard } from '@office/contracts/api'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { write } from '../api/queries.ts'
import { Button, Confirm } from '../ui/index.ts'
import { UnsentAbout } from './Unsent.tsx'
import { taskQuery } from './useTask.ts'

export function Cancel({
  task: { id, title },
  hasDaughters,
  onActing,
}: {
  task: TaskCard
  /** Some that have come out of it are still open. */
  hasDaughters: boolean
  onActing: (isActing: boolean) => void
}) {
  const [isAsking, setAsking] = useState(false)
  const cancel = useMutation(write('cancelTask'))
  return (
    <div className="space-y-3">
      <Button onClick={() => setAsking(true)}>Cancelar la tarea</Button>
      {isAsking && (
        <Confirm
          title={`¿Cancelar «${title}»?`}
          yes="Cancelar la tarea"
          no="Dejarla seguir"
          busy={cancel.isPending && 'Cancelándola…'}
          onNo={() => setAsking(false)}
          onYes={() => {
            onActing(true)
            cancel.mutate(
              { params: { taskId: id } },
              { onSettled: () => setAsking(false), onError: () => onActing(false) },
            )
          }}
        >
          Nadie seguirá con ella{hasDaughters && ', ni con las que han salido de ella'}. Lo que ya
          esté hecho se queda. No se puede deshacer, pero puedes volver a pedirlo.
        </Confirm>
      )}
      {cancel.error && (
        <UnsentAbout
          error={cancel.error}
          about={taskQuery(id)}
          failed="No se ha cancelado"
          unsure="No se sabe si se ha cancelado"
          never="No se ha cancelado"
          look="Mirar cómo está"
        >
          Míralo antes de repetirlo.
        </UnsentAbout>
      )}
    </div>
  )
}
