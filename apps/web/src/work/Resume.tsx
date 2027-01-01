import { useMutation } from '@tanstack/react-query'
import { type SubmitEvent, useState } from 'react'
import { write } from '../api/queries.ts'
import { readMoney } from '../format.ts'
import { Button, Notice, TextField } from '../ui/index.ts'

/** The most that the server takes at once. */
const MOST_USD = 100

/** One that has stopped: why, and what whoever is looking can do about it. */
export function Resume({
  taskId,
  reason,
  isForMoney,
  hasSay,
  mayGiveMore,
  onSent,
}: {
  taskId: string
  /** In the words of whoever left it. */
  reason: string | null
  isForMoney: boolean
  hasSay: boolean
  mayGiveMore: boolean
  onSent: () => void
}) {
  const resume = useMutation(write('resumeTask'))
  const [extra, setExtra] = useState('')
  const [error, setError] = useState<string | null>(null)
  const isMine = hasSay && (!isForMoney || mayGiveMore)

  const send = (event: SubmitEvent) => {
    event.preventDefault()
    if (resume.isPending) return
    const more = extra.trim() ? readMoney(extra) : null
    const wrong =
      extra.trim() && !more
        ? 'Escribe una cantidad, como 0,25.'
        : more && more > MOST_USD
          ? `Como mucho, ${MOST_USD} $ cada vez.`
          : null
    setError(wrong)
    if (wrong) return
    onSent()
    resume.mutate({ params: { taskId }, body: { extraBudgetUsd: more } })
  }
  if (!hasSay) {
    return (
      <Notice title={reason ?? undefined}>
        Puede seguir con ella quien la pidió, y quien puede encargar trabajo al orquestador.
      </Notice>
    )
  }
  return (
    <form
      onSubmit={send}
      noValidate
      data-mine={isMine || undefined}
      className={isMine ? 'cloud space-y-4 p-4' : 'space-y-4 border-rule border-l-[3px] pl-4'}
    >
      {reason && <p className="font-[560]">{reason}</p>}
      {isForMoney && mayGiveMore && (
        <TextField
          label="Dinero que le añades"
          isOptional
          hint="Solo sube el tope de esta tarea. Si lo que se ha acabado es lo de hoy, no basta: espera a mañana."
          unit="$"
          inputMode="decimal"
          autoComplete="off"
          className="max-w-sm"
          value={extra}
          onChange={({ target }) => {
            setExtra(target.value)
            setError(null)
          }}
          error={error}
        />
      )}
      <p className="text-soft">
        Sigue por donde iba: lo que ya estaba hecho no se repite.
        {isForMoney &&
          !mayGiveMore &&
          ' Darle más dinero es cosa de quien lleva los topes de gasto. Sin eso, volverá a pararse enseguida.'}
      </p>
      {resume.error && (
        <Notice tone="problem" isNews title="No ha podido seguir">
          {resume.error.message}
        </Notice>
      )}
      <Button
        type="submit"
        kind={isMine ? 'primary' : 'secondary'}
        busy={resume.isPending && 'Poniéndola en marcha…'}
      >
        Seguir con la tarea
      </Button>
    </form>
  )
}
