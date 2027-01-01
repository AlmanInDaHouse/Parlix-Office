import type { TaskCard } from '@office/contracts/api'
import { useMutation } from '@tanstack/react-query'
import { type SubmitEvent, useState } from 'react'
import { write } from '../api/queries.ts'
import { useSession } from '../frame/session.ts'
import { useLive } from '../live/store.ts'
import { Button, Notice, TextArea } from '../ui/index.ts'
import { useDraft } from './draft.ts'

/** What one needs, in one's own words. Who does it is up to the orchestrator. */
export function Ask({ onAsked }: { onAsked: (task: TaskCard) => void }) {
  const { models } = useSession()
  const text = useDraft((draft) => draft.text)
  const ask = useMutation(write('createTask'))
  const [isEmpty, setEmpty] = useState(false)
  const isHalted = useLive(
    ({ snapshot }) => snapshot?.agents.find(({ orchestrator }) => orchestrator)?.halted ?? false,
  )

  const send = (event: SubmitEvent) => {
    event.preventDefault()
    if (ask.isPending) return
    const asked = text.trim()
    setEmpty(!asked)
    if (!asked) return
    ask
      .mutateAsync({ body: { text: asked, budgetUsd: null } }, { onSuccess: onAsked })
      // Also if they have gone somewhere else meanwhile: what has been asked for is no draft any more.
      .then(
        () => useDraft.setState((now) => (now.text.trim() === asked ? { text: '' } : now)),
        () => {},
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
      {ask.error && (
        <Notice tone="problem" isNews title="No se ha podido pedir">
          {ask.error.message}
        </Notice>
      )}
      <Button type="submit" kind="primary" busy={ask.isPending && 'Pidiéndoselo…'}>
        Pedírselo al orquestador
      </Button>
    </form>
  )
}
