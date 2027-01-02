import type { Approval } from '@office/contracts/api'
import { type SubmitEvent, useState } from 'react'
import { Button, TextArea } from '../ui/index.ts'
import { keepDeciding, useDeciding } from './draft.ts'
import { useIsHalted } from './useApproval.ts'

/**
 * To say yes, to say no and why, or to put it in other words, which is done up there, in the mail itself. Only for
 * whoever can, and only about what is on the screen.
 */
export function Decision({
  approval,
  body,
  isBack,
  onDecide,
}: {
  approval: Approval
  /** The text that they can put in other words, if it has one. */
  body: string | null
  /** They were changing the text and have left it: the keyboard comes back to where they started. */
  isBack: boolean
  onDecide: (note: string | null) => void
}) {
  const { id, agentId, action } = approval
  const { isRejecting, note, sending } = useDeciding(id)
  const isHalted = useIsHalted(agentId)
  const [isWrong, setWrong] = useState(false)
  const [hasLeft, setLeft] = useState(false)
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
            onClick={() => {
              keepDeciding(id, { isRejecting: false })
              setLeft(true)
            }}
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
          autoFocus={hasLeft}
          onClick={() => keepDeciding(id, { isRejecting: true, from: approval })}
        >
          Rechazar
        </Button>
        {body !== null && (
          <Button
            busy={sending && 'Cambiar el texto'}
            autoFocus={isBack}
            onClick={() => keepDeciding(id, { text: body, from: approval })}
          >
            Cambiar el texto
          </Button>
        )}
      </div>
    </div>
  )
}
