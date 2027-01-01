import type { TaskDetail } from '@office/contracts/api'
import { can } from '@office/contracts/api'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useId, useRef } from 'react'
import { read } from '../api/queries.ts'
import { money, when } from '../format.ts'
import { useSession } from '../frame/session.ts'
import { DepartmentName } from '../inspector/parts.tsx'
import { useLive } from '../live/store.ts'
import { Markdown } from '../reading/Markdown.tsx'
import { Fact, Facts, Pending } from '../ui/index.ts'
import { Cancel } from './Cancel.tsx'
import { DocumentLink, PartyLink, TaskLink } from './links.tsx'
import { Outside } from './Outside.tsx'
import { Section } from './Parts.tsx'
import { Questions } from './Questions.tsx'
import { Resume } from './Resume.tsx'
import { Simulated } from './Simulated.tsx'
import { Steps } from './Steps.tsx'
import { hasSay, mayAnswer, mayGiveMore } from './say.ts'
import { TaskMark } from './TaskMark.tsx'
import { isKept, useFamily, useTaskNews } from './useTask.ts'
import { isClosed, reasonOf, whatNow } from './words.ts'

const nothing = () => {}

/**
 * All of a task, on its page and next to the office. What is asked of somebody goes first, and then how it has
 * come out; how it was done is for whoever wants to know more.
 */
export function TaskView({
  detail,
  isBeside = false,
  onWriting = nothing,
}: {
  detail: TaskDetail
  isBeside?: boolean
  onWriting?: (isWriting: boolean) => void
}) {
  const session = useSession()
  const agents = useLive(({ snapshot }) => snapshot?.agents)
  const { mother, daughters } = useFamily(detail)
  useTaskNews(detail)

  const { task, request, questions, result, documentIds, budgetUsd, spentUsd } = detail
  const { status, assignee } = task
  const isStopped = status === 'stuck' || status === 'budget_stopped'
  const cards = daughters.flatMap(({ card }) => card ?? [])
  const canManage = hasSay(session, task, mother.card)
  const now = whatNow(detail, {
    daughters: cards,
    haltedIds: (agents ?? []).filter(({ halted }) => halted).map(({ agentId }) => agentId),
    orchestratorId: agents?.find(({ orchestrator }) => orchestrator)?.agentId,
  })

  // Once it has been answered, its form is not there any more: the keyboard goes to how the task is now, and
  // not back to the top of the page.
  const top = useRef<HTMLDivElement>(null)
  const hasActed = useRef(false)
  const onSent = () => {
    hasActed.current = true
  }
  const waiting = questions.find((question) => question.status === 'pending')?.id
  const state = `${status} ${waiting ?? ''}`
  const last = useRef(state)
  useEffect(() => {
    if (last.current === state) return
    last.current = state
    if (hasActed.current) top.current?.focus({ preventScroll: true })
    hasActed.current = false
  }, [state])

  const level = isBeside ? 3 : 2
  const stepsId = useId()
  const isSaidByTitle = request.trusted && request.text.trim() === task.title.trim()
  return (
    <div className="@container">
      <div className="grid gap-x-12 gap-y-8 @3xl:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0 space-y-8">
          <div className="space-y-4">
            <div ref={top} tabIndex={-1} className="space-y-1 outline-none">
              <TaskMark status={status} className="text-lg" />
              {now && <p className="max-w-prose text-soft">{now}</p>}
            </div>
            <Questions
              questions={questions}
              canAnswer={(question) => mayAnswer(session, question, task, mother.card)}
              onWriting={onWriting}
              onSent={onSent}
            />
            {isStopped && (
              <Resume
                // When it stops again it is another stop: what had been written was for the last one.
                key={reasonOf(detail)}
                taskId={task.id}
                reason={reasonOf(detail)}
                isForMoney={status === 'budget_stopped'}
                hasSay={canManage}
                mayGiveMore={mayGiveMore(session, [
                  ...task.departmentIds,
                  ...cards.flatMap(({ departmentIds }) => departmentIds),
                ])}
                onSent={onSent}
              />
            )}
            {status === 'waiting_approval' && (
              <Pending phase={3}>Ver qué quiere hacer, y darle permiso o no.</Pending>
            )}
          </div>

          {(result || documentIds.length > 0) && (
            <Section title="Resultado" level={level}>
              <div className="max-w-prose space-y-4">
                {result && <Markdown text={result} top={level + 1} />}
                {documentIds.length > 0 && (
                  <ul className="divide-y divide-line border-line border-y">
                    {documentIds.map((id) => (
                      <Paper key={id} id={id} />
                    ))}
                  </ul>
                )}
              </div>
            </Section>
          )}

          {!isSaidByTitle && (
            <Section title="Lo que se pidió" level={level}>
              {request.trusted ? (
                <p className="wrap-break-word max-w-prose whitespace-pre-wrap">{request.text}</p>
              ) : (
                <Outside className="max-w-prose">
                  <p className="wrap-break-word whitespace-pre-wrap">{request.text}</p>
                </Outside>
              )}
            </Section>
          )}

          <Section title="Paso a paso" level={level} titleId={stepsId}>
            <Steps detail={detail} labelledBy={stepsId} />
          </Section>

          {daughters.length > 0 && (
            <Section title="Tareas que han salido de esta" level={level}>
              <ul className="divide-y divide-line border-line border-b">
                {daughters.map(({ id, card, isHidden }) => (
                  <li key={id} className="relative py-3 first:pt-0">
                    {card ? (
                      <>
                        <TaskLink taskId={id} isBeside={isBeside} fills>
                          {card.title}
                        </TaskLink>
                        <div>
                          <TaskMark status={card.status} />
                        </div>
                      </>
                    ) : (
                      <span className="text-soft">
                        {isHidden ? 'Una que no puedes abrir' : 'Buscándola…'}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </div>

        <div className="space-y-6">
          <Facts>
            <Fact name={task.origin === 'mail' ? 'Llegó por correo' : 'La pidió'}>
              {task.requestedBy.label}
              <span className="block text-sm text-soft">{when(task.createdAt)}</span>
            </Fact>
            {assignee && (
              <Fact name="La tiene">
                <PartyLink party={assignee} isBeside={isBeside} />
              </Fact>
            )}
            {task.departmentIds.length > 0 && (
              <Fact name="Pasa por">
                {task.departmentIds.map((id) => (
                  <DepartmentName key={id} id={id} />
                ))}
              </Fact>
            )}
            <Fact name="Gastado">
              {money(spentUsd)} de {money(budgetUsd)}
            </Fact>
            {task.parentTaskId && (
              <Fact name="Viene de">
                {mother.card ? (
                  <TaskLink taskId={task.parentTaskId} isBeside={isBeside}>
                    {mother.card.title}
                  </TaskLink>
                ) : mother.isHidden ? (
                  'Sale de otra tarea, que no puedes abrir'
                ) : (
                  'Buscándola…'
                )}
              </Fact>
            )}
          </Facts>
          <Simulated />
          {!isClosed(status) &&
            (canManage ? (
              <Cancel
                task={task}
                hasDaughters={cards.some((card) => !isClosed(card.status))}
                onSent={onSent}
              />
            ) : (
              !can(session, 'tasks.request') && (
                <p className="text-sm text-soft">
                  Puede cancelarla quien la pidió, y quien puede encargar trabajo.
                </p>
              )
            ))}
        </div>
      </div>
    </div>
  )
}

function Paper({ id }: { id: string }) {
  const { data, error } = useQuery(read('getDocument', { params: { documentId: id } }))
  const isHidden = isKept(error)
  return (
    <li className="relative py-3">
      {data && !isHidden ? (
        <>
          <DocumentLink documentId={id} fills>
            {data.document.title}
          </DocumentLink>
          <p className="text-sm text-soft">
            {data.document.kind === 'offer' ? 'Oferta, para leerla y revisarla' : 'Documento'}
          </p>
        </>
      ) : isHidden ? (
        <>
          <p>Un documento que no puedes abrir</p>
          <p className="text-sm text-soft">
            Lo abre quien puede ver el trabajo del departamento que lo ha hecho.
          </p>
        </>
      ) : (
        <span className="text-soft">{error?.message ?? 'Buscando el documento…'}</span>
      )}
    </li>
  )
}
