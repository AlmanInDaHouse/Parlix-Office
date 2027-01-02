import type { TaskCard } from '@office/contracts/api'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type SubmitEvent, useState } from 'react'
import { write } from '../api/queries.ts'
import { useSession } from '../frame/session.ts'
import { useLive } from '../live/store.ts'
import { Button, buttonLook, Notice, TextArea } from '../ui/index.ts'
import { useDraft } from './draft.ts'
import { Unsent } from './Unsent.tsx'

/** What one needs, in one's own words. Who does it is up to the orchestrator. */
export function Ask({
  onAsked,
  isByAll = false,
}: {
  onAsked: (task: TaskCard) => void
  /** All of the tasks are already next to it, and not only some. */
  isByAll?: boolean
}) {
  const { models } = useSession()
  const queries = useQueryClient()
  const { text, isSending, failure } = useDraft()
  const ask = useMutation(write('createTask'))
  const [isEmpty, setEmpty] = useState(false)
  const isHalted = useLive(
    ({ snapshot }) => snapshot?.agents.find(({ orchestrator }) => orchestrator)?.halted ?? false,
  )

  const send = (event: SubmitEvent) => {
    event.preventDefault()
    if (isSending) return
    const asked = text.trim()
    setEmpty(!asked)
    if (!asked) return
    useDraft.setState({ isSending: true, failure: null })
    ask
      .mutateAsync({ body: { text: asked, budgetUsd: null } }, { onSuccess: onAsked })
      // Also if they have gone somewhere else meanwhile: what has been asked for is no draft any more.
      .then(
        () =>
          useDraft.setState((now) => ({
            isSending: false,
            text: now.text.trim() === asked ? '' : now.text,
          })),
        (failure) => {
          useDraft.setState({ isSending: false, failure })
          // If it did arrive, it is in the list: that is where they are going to be told to look.
          void queries.invalidateQueries({ queryKey: ['listTasks'] })
        },
      )
  }
  return (
    <form onSubmit={send} className="space-y-4" noValidate>
      <TextArea
        label="¿Qué necesitas?"
        hint={
          <>
            Dilo con tus palabras. El orquestador decide quién lo hace, y si le falta algo, te
            pregunta.
            {models === 'simulated' &&
              ' Prueba con «Prepara una oferta para una oficina de 90 m²».'}
          </>
        }
        rows={4}
        maxLength={8000}
        value={text}
        onChange={({ target }) => {
          useDraft.setState({ text: target.value })
          if (isEmpty) setEmpty(false)
        }}
        error={isEmpty ? 'Escribe qué necesitas.' : null}
      />
      {isHalted && (
        <Notice>
          El orquestador está parado. Puedes pedírselo ya, pero no lo leerá hasta que alguien lo
          vuelva a poner en marcha.
        </Notice>
      )}
      {/* Without anything written there is nothing to repeat. */}
      {failure && text.trim() && (
        <Unsent
          error={failure}
          failed="No se ha podido pedir"
          unsure="No se sabe si se ha pedido"
          action={
            !isByAll && (
              <Link to="/tareas" search={{ cuales: 'todas' }} className={buttonLook()}>
                Ver todas las tareas
              </Link>
            )
          }
        >
          Mira si ya está entre las tareas, también entre las terminadas. Si está, no lo repitas: se
          haría dos veces.
        </Unsent>
      )}
      <Button type="submit" kind="primary" busy={isSending && 'Pidiéndoselo…'}>
        Pedírselo al orquestador
      </Button>
    </form>
  )
}
