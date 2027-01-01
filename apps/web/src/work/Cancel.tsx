import type { TaskCard } from '@office/contracts/api'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { write } from '../api/queries.ts'
import { Button, Confirm, Notice } from '../ui/index.ts'

export function Cancel({
  task: { id, title },
  hasDaughters,
  onSent,
}: {
  task: TaskCard
  /** Some that have come out of it are still open. */
  hasDaughters: boolean
  onSent: () => void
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
            onSent()
            cancel.mutate({ params: { taskId: id } }, { onSettled: () => setAsking(false) })
          }}
        >
          Nadie seguirá con ella{hasDaughters && ', ni con las que han salido de ella'}. Lo que ya
          esté hecho se queda. No se puede deshacer, pero puedes volver a pedirlo.
        </Confirm>
      )}
      {cancel.error && (
        <Notice tone="problem" isNews title="No se ha cancelado">
          {cancel.error.message}
        </Notice>
      )}
    </div>
  )
}
