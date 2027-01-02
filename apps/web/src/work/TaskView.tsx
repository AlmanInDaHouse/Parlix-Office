import type { TaskDetail } from '@office/contracts/api'
import { can } from '@office/contracts/api'
import { useId, useLayoutEffect, useRef } from 'react'
import { AsksPermission, PermissionsOfTask } from '../approvals/OfTask.tsx'
import { money } from '../format.ts'
import { useSession } from '../frame/session.ts'
import { DepartmentName } from '../inspector/parts.tsx'
import { useLive } from '../live/store.ts'
import { Markdown } from '../reading/Markdown.tsx'
import { Fact, Facts } from '../ui/index.ts'
import { Audit } from './Audit.tsx'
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
import { askedAt, useMother, useTaskNews } from './useTask.ts'
import { isClosed, reasonOf, whatNow } from './words.ts'

/**
 * All of a task, on its page and next to the office. What is asked of somebody goes first, and then how it has
 * come out; how it was done is for whoever wants to know more.
 */
export function TaskView({ detail, isBeside = false }: { detail: TaskDetail; isBeside?: boolean }) {
  const session = useSession()
  const agents = useLive(({ snapshot }) => snapshot?.agents)
  const mother = useMother(detail.task)
  useTaskNews(detail)

  const { task, request, questions, result, documents, children, budgetUsd, spentUsd } = detail
  const { status, assignee } = task
  const isStopped = status === 'stuck' || status === 'budget_stopped'
  const canManage = hasSay(session, task, mother.card)
  const now = whatNow(detail, {
    haltedIds: (agents ?? []).filter(({ halted }) => halted).map(({ agentId }) => agentId),
    orchestratorId: agents?.find(({ orchestrator }) => orchestrator)?.agentId,
  })

  // Once it has been answered, its form is not there any more: the keyboard goes to how the task is now, and
  // not back to the top of the page.
  const top = useRef<HTMLDivElement>(null)
  const hasActed = useRef(false)
  const onActing = (isActing: boolean) => {
    hasActed.current = isActing
  }
  const goToTop = () => top.current?.focus({ preventScroll: true })
  const waiting = questions.find((question) => question.status === 'pending')?.id
  const state = `${status} ${waiting ?? ''}`
  const last = useRef(state)
  // As soon as it is drawn: a moment later the app gives the keyboard to whatever was around what has gone.
  useLayoutEffect(() => {
    if (last.current === state) return
    last.current = state
    // They may have gone on to something else while it was on its way, and then nothing has gone from under them.
    const isAdrift = !document.activeElement || document.activeElement === document.body
    if (hasActed.current && isAdrift) goToTop()
    hasActed.current = false
  }, [state])

  const asked = askedAt(task)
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
              onActing={onActing}
              onAdrift={goToTop}
            />
            {isStopped && (
              <Resume
                // When it stops again it is another stop: what had been written was for the last one.
                key={reasonOf(detail)}
                taskId={task.id}
                reason={reasonOf(detail)}
                isForMoney={status === 'budget_stopped'}
                budgetStop={detail.budgetStop}
                hasSay={canManage}
                mayGiveMore={mayGiveMore(session, [
                  ...task.departmentIds,
                  ...children.flatMap(({ departmentIds }) => departmentIds),
                ])}
                onActing={onActing}
              />
            )}
            {status === 'waiting_approval' && (
              <AsksPermission approvalIds={detail.approvalIds} isBeside={isBeside} />
            )}
          </div>

          {(result || documents.length > 0) && (
            <Section title="Resultado" level={level}>
              <div className="max-w-prose space-y-4">
                {result && <Markdown text={result} top={level + 1} />}
                {documents.length > 0 && (
                  <ul className="divide-y divide-line border-line border-y">
                    {documents.map((paper) => (
                      <Paper key={paper.id} {...paper} />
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

          <PermissionsOfTask approvalIds={detail.approvalIds} isBeside={isBeside} level={level} />

          {children.length > 0 && (
            <Section title="Tareas que han salido de esta" level={level}>
              <ul className="divide-y divide-line border-line border-b">
                {children.map(({ id, title, status }) => (
                  <li key={id} className="relative py-3 first:pt-0">
                    <TaskLink taskId={id} isBeside={isBeside} fills>
                      {title}
                    </TaskLink>
                    <div>
                      <TaskMark status={status} />
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <Audit taskId={task.id} level={level} />
        </div>

        <div className="space-y-6">
          <Facts>
            <Fact name={task.origin === 'mail' ? 'Llegó por correo' : 'La pidió'}>
              {task.requestedBy.label}
              {asked && <span className="block text-sm text-soft">{asked}</span>}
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
                hasDaughters={children.some((child) => !isClosed(child.status))}
                onActing={onActing}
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

function Paper({ id, title, departmentId }: TaskDetail['documents'][number]) {
  return (
    <li className="relative py-3">
      {title !== null ? (
        <>
          <DocumentLink documentId={id} fills>
            {title}
          </DocumentLink>
          <p className="text-sm text-soft">Para leerlo y revisarlo</p>
        </>
      ) : (
        <>
          <p>Un documento que no puedes abrir</p>
          <div className="text-sm text-soft">
            Lo abre quien puede ver el trabajo de este departamento:{' '}
            <DepartmentName id={departmentId} />
          </div>
        </>
      )}
    </li>
  )
}
