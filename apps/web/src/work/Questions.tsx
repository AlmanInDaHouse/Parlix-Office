import type { Question, QuestionAnswer } from '@office/contracts/api'
import { useMutation } from '@tanstack/react-query'
import { type SubmitEvent, useEffect, useState } from 'react'
import { write } from '../api/queries.ts'
import { Button, Choice, Notice, TextArea } from '../ui/index.ts'

/**
 * What the orchestrator asks, for whoever can answer it and for whoever can only read it. It is still here once
 * it has been answered, without anything on the screen: somebody else may have got there first, and then what this
 * person had written cannot just go away.
 */
export function Questions({
  questions,
  canAnswer,
  onWriting,
  onSent,
}: {
  questions: readonly Question[]
  canAnswer: (question: Question) => boolean
  /** Whether there is something written that would be lost. */
  onWriting: (isWriting: boolean) => void
  onSent: () => void
}) {
  const answer = useMutation(write('answerQuestion'))
  const [lost, setLost] = useState<{ message: string; text: string | null } | null>(null)
  const pending = questions.filter(({ status }) => status === 'pending')
  const send = (questionId: string, body: QuestionAnswer) => {
    setLost(null)
    onSent()
    answer.mutate(
      { params: { questionId }, body },
      { onError: ({ message }) => setLost({ message, text: body.text }) },
    )
  }
  return (
    <>
      {lost && (
        <Notice tone="problem" isNews title="Tu respuesta no se ha enviado">
          <p>{lost.message}</p>
          {lost.text && pending.length === 0 && <p>Habías escrito: «{lost.text}»</p>}
        </Notice>
      )}
      {pending.map((question) =>
        canAnswer(question) ? (
          <Answer
            key={question.id}
            question={question}
            isSending={answer.isPending}
            onSend={(body) => send(question.id, body)}
            onWriting={onWriting}
          />
        ) : (
          <Notice key={question.id} title={question.text}>
            {question.about === 'information'
              ? 'Contesta quien puede encargar trabajo, o quien pidió la tarea.'
              : 'Contesta quien puede encargar trabajo al orquestador.'}
          </Notice>
        ),
      )}
    </>
  )
}

/** With their own words, when none of the suggestions will do. No identifier is a word like this one. */
const OTHER = 'otra'

function Answer({
  question: { about, text: asked, options },
  isSending,
  onSend,
  onWriting,
}: {
  question: Question
  isSending: boolean
  onSend: (answer: QuestionAnswer) => void
  onWriting: (isWriting: boolean) => void
}) {
  const [chosen, setChosen] = useState('')
  const [text, setText] = useState('')
  const [isWrong, setWrong] = useState(false)
  const isOpen = about === 'information'
  const written = text.trim()
  const option = options.find(({ id }) => id === chosen)

  const isWriting = written !== ''
  useEffect(() => {
    onWriting(isWriting)
    return () => onWriting(false)
  }, [isWriting, onWriting])

  const isAnswered = Boolean(option) || (isOpen && isWriting)
  const send = (event: SubmitEvent) => {
    event.preventDefault()
    if (isSending) return
    setWrong(!isAnswered)
    if (isAnswered) onSend({ optionId: option?.id ?? null, text: (isOpen && written) || null })
  }
  const field = (
    <TextArea
      label={options.length > 0 ? 'Con tus palabras' : 'Tu respuesta'}
      isOptional={options.length > 0 && chosen !== OTHER}
      rows={2}
      maxLength={1000}
      value={text}
      onChange={({ target }) => setText(target.value)}
      error={
        isWrong && !isAnswered && (options.length === 0 || chosen === OTHER)
          ? 'Escribe la respuesta.'
          : null
      }
    />
  )
  return (
    <form onSubmit={send} noValidate data-mine className="cloud space-y-4 p-4">
      {options.length > 0 ? (
        <>
          <Choice
            label={asked}
            isQuestion
            options={[
              ...options.map(({ id, label, detail }) => ({ value: id, label, hint: detail })),
              ...(isOpen ? [{ value: OTHER, label: 'Otra cosa' }] : []),
            ]}
            value={chosen}
            onChange={setChosen}
            error={
              isWrong && !isAnswered && chosen !== OTHER
                ? isOpen
                  ? 'Elige una, o escribe la respuesta.'
                  : 'Elige una de la lista.'
                : null
            }
          />
          {isOpen && field}
        </>
      ) : (
        <fieldset className="min-w-0">
          <legend className="float-left mb-3 w-full font-[560] text-lg">{asked}</legend>
          <div className="clear-both">{field}</div>
        </fieldset>
      )}
      {about === 'person' && option && (
        // Before it is done: it is about somebody else, and it lasts longer than this task (section 12).
        <Notice title="Esto se queda apuntado">
          Si {option.label} no tenía esta responsabilidad, quedará apuntada en su ficha, y lo verá.
          El orquestador le pasará también lo que llegue de esto más adelante.
        </Notice>
      )}
      <Button type="submit" kind="primary" busy={isSending && 'Contestando…'}>
        Contestar
      </Button>
    </form>
  )
}
