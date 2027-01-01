import type { Question, QuestionAnswer } from '@office/contracts/api'
import { useMutation } from '@tanstack/react-query'
import {
  type RefObject,
  type SubmitEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { mayPass } from '../api/client.ts'
import { write } from '../api/queries.ts'
import { useSession } from '../frame/session.ts'
import { announce, Button, Choice, Notice, TextArea } from '../ui/index.ts'
import {
  type Answering,
  dropAnswer,
  isSameAnswer,
  keepAnswer,
  useAnswer,
  useAnswers,
} from './draft.ts'
import { UnsentAbout } from './Unsent.tsx'
import { taskQuery } from './useTask.ts'

/** With their own words, when none of the suggestions will do. No identifier is a word like this one. */
const OTHER = 'otra'

const saidIn = ({ chosen, text }: Answering) =>
  [chosen?.id === OTHER ? null : chosen?.label, text.trim()].filter(Boolean).join('. ')

/**
 * What the orchestrator asks, for whoever can answer it and for whoever can only read it. What this person was
 * writing stays when somebody else gets there first, with its question, until they take it away themselves.
 */
export function Questions({
  questions,
  canAnswer,
  onActing,
  onAdrift,
}: {
  questions: readonly Question[]
  canAnswer: (question: Question) => boolean
  /** Something has been sent, or it has come back without having been done. */
  onActing: (isActing: boolean) => void
  /** Whoever was here has nothing left here: the keyboard has to go somewhere. */
  onAdrift: () => void
}) {
  const { user } = useSession()
  const drafts = useAnswers()
  /** It was sent, the connection was cut, and now the task has it: it did arrive. */
  const hasArrived = ({ id, answer }: Question) => {
    const draft = drafts[id]
    return Boolean(
      draft?.failure &&
        mayPass(draft.failure) &&
        answer?.by.id === user.id &&
        isSameAnswer(draft, answer),
    )
  }
  const arrivedId = questions.find(hasArrived)?.id
  useEffect(() => {
    if (!arrivedId) return
    dropAnswer(arrivedId)
    announce('Tu respuesta ha llegado.')
  }, [arrivedId])

  // Its form goes away with the keyboard inside: it is taken to what they had written there, if there is something.
  const wasInside = useRef(false)
  const left = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!wasInside.current) return
    wasInside.current = false
    // To write it they may have gone down a good way, and it is above: they are taken to where it can be seen.
    if (left.current) left.current.focus()
    else onAdrift()
  })
  return (
    <>
      {questions.map((question) => {
        const draft = drafts[question.id]
        if (question.status === 'pending') {
          return canAnswer(question) ? (
            <Answer
              key={question.id}
              question={question}
              onActing={onActing}
              wasInside={wasInside}
            />
          ) : (
            <Notice key={question.id} title={question.text}>
              {question.about === 'information'
                ? 'Contesta quien puede encargar trabajo, o quien pidió la tarea.'
                : 'Contesta quien puede encargar trabajo al orquestador.'}
            </Notice>
          )
        }
        if (!draft || draft.isSending || hasArrived(question) || !saidIn(draft)) return null
        return (
          <div key={question.id} ref={left} tabIndex={-1} className="outline-none">
            <Left
              question={question}
              draft={draft}
              isMine={question.answer?.by.id === user.id}
              onDrop={() => {
                dropAnswer(question.id)
                onAdrift()
              }}
            />
          </div>
        )
      })}
    </>
  )
}

/** What this person had written and is not going to be sent any more. Only they can take it away. */
function Left({
  question: { text: asked, answer },
  draft,
  isMine,
  onDrop,
}: {
  question: Question
  draft: Answering
  isMine: boolean
  onDrop: () => void
}) {
  const hasWritten = draft.text.trim() !== ''
  return (
    <Notice
      isNews
      title={
        !answer
          ? 'Ya no hace falta contestarla'
          : isMine
            ? 'Ya la has contestado'
            : 'Ya la ha contestado alguien'
      }
      action={
        <Button isSmall onClick={onDrop}>
          {hasWritten ? 'Quitar lo que había escrito' : 'Quitar este aviso'}
        </Button>
      }
    >
      <p className="wrap-break-word text-soft">{asked}</p>
      <p className="wrap-break-word mt-2 whitespace-pre-wrap">
        {hasWritten ? 'Habías escrito' : 'Habías elegido'}: «{saidIn(draft)}»
      </p>
    </Notice>
  )
}

function Answer({
  question: { id, taskId, about, text: asked, options },
  onActing,
  wasInside,
}: {
  question: Question
  onActing: (isActing: boolean) => void
  /** Whether the keyboard was in here when it went away. */
  wasInside: RefObject<boolean>
}) {
  const { chosen, text, isSending, failure } = useAnswer(id)
  const answer = useMutation(write('answerQuestion'))
  const [isWrong, setWrong] = useState(false)
  const isOpen = about === 'information'
  const written = text.trim()
  const option = options.find((one) => one.id === chosen?.id)

  const form = useRef<HTMLFormElement>(null)
  useLayoutEffect(() => {
    const { current: node } = form
    return () => {
      wasInside.current = node?.contains(document.activeElement) ?? false
    }
  }, [wasInside])

  const isAnswered = Boolean(option) || (isOpen && written !== '')
  const send = (event: SubmitEvent) => {
    event.preventDefault()
    if (isSending) return
    setWrong(!isAnswered)
    if (!isAnswered) return
    const body: QuestionAnswer = {
      optionId: option?.id ?? null,
      text: (isOpen && written) || null,
    }
    keepAnswer(id, { isSending: true, failure: null })
    onActing(true)
    // Also if they have gone somewhere else meanwhile.
    answer.mutateAsync({ params: { questionId: id }, body }).then(
      () => dropAnswer(id),
      (failure) => {
        keepAnswer(id, { isSending: false, failure })
        onActing(false)
      },
    )
  }
  const field = (
    <TextArea
      label={options.length > 0 ? 'Con tus palabras' : 'Tu respuesta'}
      isOptional={options.length > 0 && chosen?.id !== OTHER}
      rows={2}
      maxLength={1000}
      value={text}
      onChange={({ target }) => keepAnswer(id, { text: target.value })}
      error={
        isWrong && !isAnswered && (options.length === 0 || chosen?.id === OTHER)
          ? 'Escribe la respuesta.'
          : null
      }
    />
  )
  return (
    <>
      {failure && (
        <UnsentAbout
          error={failure}
          about={taskQuery(taskId)}
          failed="Tu respuesta no se ha enviado"
          unsure="No se sabe si tu respuesta ha llegado"
          never="Tu respuesta no ha llegado"
          look="Mirar si ha llegado"
        >
          Míralo antes de repetirla.
        </UnsentAbout>
      )}
      <form ref={form} onSubmit={send} noValidate data-mine className="cloud space-y-4 p-4">
        {options.length > 0 ? (
          <>
            <Choice
              label={asked}
              isQuestion
              options={[
                ...options.map(({ id, label, detail }) => ({ value: id, label, hint: detail })),
                ...(isOpen ? [{ value: OTHER, label: 'Otra cosa' }] : []),
              ]}
              value={chosen?.id ?? ''}
              onChange={(next) => {
                const label = options.find((one) => one.id === next)?.label ?? ''
                keepAnswer(id, { chosen: { id: next, label } })
              }}
              error={
                isWrong && !isAnswered && chosen?.id !== OTHER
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
            Si {option.label} no tenía esta responsabilidad, quedará apuntada en su ficha, y lo
            verá. El orquestador le pasará también lo que llegue de esto más adelante.
          </Notice>
        )}
        <Button type="submit" kind="primary" busy={isSending && 'Contestando…'}>
          Contestar
        </Button>
      </form>
    </>
  )
}
