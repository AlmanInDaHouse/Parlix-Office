import { previewOf } from '@office/contracts'
import type { Approval } from '@office/contracts/api'
import { type SubmitEvent, useState } from 'react'
import { Button, Fact, Facts, TextArea } from '../ui/index.ts'
import { Section } from '../work/Parts.tsx'
import { dropDeciding, keepDeciding, useDeciding } from './draft.ts'

/** The most that the tool takes. */
const LONGEST = 6000

/**
 * What will be done, word by word: a mail as the client will see it, and anything else field by field. All of it is
 * text. A model has written it with what a client sent inside, so nothing in it is a page nor a link.
 */
export function Preview({
  approval,
  level,
  canChange,
  hasChanged,
  onSave,
}: {
  approval: Approval
  level: 2 | 3
  /** Whoever is looking can put it in other words. */
  canChange: boolean
  /** It is not what they began to change, and they have not said yet that they have seen it. */
  hasChanged: boolean
  onSave: (body: string) => void
}) {
  const preview = previewOf(approval.action)
  const { text } = useDeciding(approval.id)
  if (preview.kind === 'fields') {
    return (
      <Section title="Lo que se va a hacer" level={level}>
        <Facts>
          {preview.fields.map(({ label, value }) => (
            <Fact key={label} name={label}>
              <span className="whitespace-pre-wrap">{value}</span>
            </Fact>
          ))}
        </Facts>
      </Section>
    )
  }
  const { from, to, subject, notice, body, signature } = preview
  const isChanging = canChange && text !== null
  return (
    <Section title={isOver(approval) ? 'El correo' : 'El correo que saldrá'} level={level}>
      {/* A sheet on top of the sheet: this is what will leave the company, and everything around it will not. */}
      <div className="rounded-sheet border border-rule">
        <dl className="divide-y divide-line border-rule border-b">
          <Line name="Para">{to}</Line>
          <Line name="De">{from}</Line>
          <Line name="Asunto">
            <span className="font-[560]">{subject}</span>
          </Line>
        </dl>
        <div className="wrap-break-word space-y-4 p-4">
          {notice && <p className="whitespace-pre-wrap text-soft">{notice}</p>}
          {isChanging ? (
            <Change {...{ approval, body, text, hasChanged, onSave }} />
          ) : (
            <p className="whitespace-pre-wrap">{body}</p>
          )}
          <p className="whitespace-pre-wrap text-soft">{signature}</p>
        </div>
      </div>
      {canChange && !isChanging && (
        <Button
          isSmall
          className="mt-3"
          onClick={() => keepDeciding(approval.id, { text: body, from: approval })}
        >
          Cambiar el texto
        </Button>
      )}
    </Section>
  )
}

const isOver = ({ status, outcome }: Approval) =>
  status !== 'pending' && !(status === 'approved' && !outcome)

function Line({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 px-4 py-2">
      <dt className="lettering-label w-14 shrink-0 pt-px text-sm text-soft">{name}</dt>
      <dd className="wrap-break-word min-w-0">{children}</dd>
    </div>
  )
}

function Change({
  approval: { id },
  body,
  text,
  hasChanged,
  onSave,
}: {
  approval: Approval
  body: string
  text: string
  hasChanged: boolean
  onSave: (body: string) => void
}) {
  const { sending } = useDeciding(id)
  const [error, setError] = useState<string | null>(null)
  const save = (event: SubmitEvent) => {
    event.preventDefault()
    const wrong = !text.trim()
      ? 'Escribe el texto del correo.'
      : text.trim() === body.trim()
        ? 'No has cambiado nada. Si está bien así, déjalo como estaba.'
        : hasChanged
          ? 'Mientras escribías ha cambiado lo que se va a hacer. Míralo arriba antes de guardar.'
          : null
    setError(wrong)
    if (!wrong) onSave(text.trim())
  }
  return (
    <form onSubmit={save} noValidate className="space-y-4">
      <TextArea
        label="El texto del correo"
        autoFocus
        rows={8}
        maxLength={LONGEST}
        value={text}
        onChange={({ target }) => {
          keepDeciding(id, { text: target.value })
          setError(null)
        }}
        error={error}
      />
      <p className="text-sm text-soft">
        Al guardarlo se retira esta petición y se abre otra con tu texto, que también hay que
        aprobar.
      </p>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" kind="primary" busy={sending === 'revise' && 'Guardando…'}>
          Guardar el cambio
        </Button>
        <Button
          busy={sending === 'revise' && 'Dejarlo como estaba'}
          onClick={() => dropDeciding(id)}
        >
          Dejarlo como estaba
        </Button>
      </div>
    </form>
  )
}
