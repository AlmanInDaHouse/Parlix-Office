import type { Approval } from '@office/contracts/api'
import { type SubmitEvent, useState } from 'react'
import { Button, TextArea } from '../ui/index.ts'
import { keepDeciding, useDeciding } from './draft.ts'
import { useIsHalted } from './useApproval.ts'

/** To say yes, or to say no and why. Only for whoever can, and only about what is on the screen. */
export function Decision({
  approval,
  onDecide,
}: {
  approval: Approval
  onDecide: (note: string | null) => void
}) {
  const { id, agentId, action } = approval
  const { isRejecting, note, sending } = useDeciding(id)
  const isHalted = useIsHalted(agentId)
  const [isWrong, setWrong] = useState(false)
  const send = (event: SubmitEvent) => {
    event.preventDefault()
    setWrong(!note.trim())
    if (note.trim()) onDecide(note.trim())
  }
  if (isRejecting) {
    return (
      <form onSubmit={send} noValidate data-mine className="cloud space-y-4 p-4">
        <TextArea
          label="Por qué lo rechazas"
          hint="Lo leerá el agente, para proponer otra cosa o dejarlo."
          autoFocus
          maxLength={1000}
          value={note}
          onChange={({ target }) => keepDeciding(id, { note: target.value })}
          error={
            isWrong && !note.trim()
              ? 'Escribe por qué: sin eso, el agente no sabe qué corregir.'
              : null
          }
        />
        <div className="flex flex-wrap gap-3">
          <Button type="submit" kind="primary" busy={sending === 'reject' && 'Rechazándolo…'}>
            Rechazar
          </Button>
          <Button
            busy={sending && 'Volver'}
            onClick={() => keepDeciding(id, { isRejecting: false })}
          >
            Volver
          </Button>
        </div>
      </form>
    )
  }
  return (
    <div data-mine className="cloud space-y-4 p-4">
      <p>
        {action.tool.startsWith('mail.')
          ? 'Si lo apruebas, el correo sale tal como lo ves.'
          : 'Si lo apruebas, se hace tal como lo ves.'}
        {isHalted &&
          ' Pero el agente está parado: aunque lo apruebes, no se hará hasta que alguien lo vuelva a poner en marcha.'}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button
          kind="primary"
          busy={sending === 'approve' && 'Aprobándolo…'}
          onClick={() => onDecide(null)}
        >
          Aprobar
        </Button>
        <Button
          busy={sending && 'Rechazar'}
          onClick={() => keepDeciding(id, { isRejecting: true, from: approval })}
        >
          Rechazar
        </Button>
      </div>
    </div>
  )
}
