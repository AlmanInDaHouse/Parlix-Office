import type { Question, TaskDetail, TaskStatus, TaskStep } from '@office/contracts/api'
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { money } from '../format.ts'
import { Icon } from '../ui/index.ts'
import { storyOf } from './story.ts'
import { STEP_STATE, TASK_STATUS, type TaskLook } from './words.ts'

const LOOKS: Record<Exclude<TaskStep['status'], 'done'>, TaskLook> = {
  started: TASK_STATUS.working,
  waiting: TASK_STATUS.queued,
  failed: TASK_STATUS.failed,
  skipped: TASK_STATUS.cancelled,
}
const same = (a: string | null, b: string | null) => a?.trim() === b?.trim()

/**
 * What each one has done, in order, with what it has cost. Without the hours: from two in a row anyone could
 * tell how long a person took (section 12).
 */
export function Steps({
  detail,
  labelledBy,
}: {
  detail: Pick<TaskDetail, 'task' | 'steps' | 'questions' | 'request' | 'result'>
  labelledBy: string
}) {
  const { task, request, result } = detail
  const story = storyOf(detail)
  if (story.length === 0) return <p className="text-soft">Todavía no ha empezado nadie.</p>
  return (
    <ol aria-labelledby={labelledBy}>
      {story.map((passage) =>
        passage.type === 'step' ? (
          <Step
            key={passage.id}
            taskId={task.id}
            step={passage.step}
            isLeft={isLeft(passage.step, task.status)}
            hidesSummary={
              // Already read a little above: what was asked, how it came out, or why it has stopped.
              same(passage.step.summary, request.text) ||
              (passage.step.kind === 'close' && result !== null) ||
              isLeft(passage.step, task.status)
            }
          />
        ) : (
          <Answered key={passage.id} question={passage.question} />
        ),
      )}
    </ol>
  )
}

/** The one in which a task has stopped. What it says is why, and that goes above everything. */
const isLeft = ({ status }: TaskStep, task: TaskStatus) =>
  status === 'waiting' && (task === 'stuck' || task === 'budget_stopped')

/** One under the other on the same line, like the dimensions of a wall. */
function Mark({ children, stamp }: { children: ReactNode; stamp: ReactNode }) {
  return (
    <li className="relative grid grid-cols-[1.25rem_minmax(0,1fr)] gap-3 pb-6 before:absolute before:top-6 before:bottom-0 before:left-2.25 before:border-line before:border-l last:pb-0 last:before:hidden">
      <span aria-hidden="true" className="flex h-[1lh] items-center justify-center">
        {stamp}
      </span>
      <div>{children}</div>
    </li>
  )
}

function Step({
  taskId,
  step: { id, title, status, by, costUsd, summary, hasContext },
  isLeft,
  hidesSummary,
}: {
  taskId: string
  step: TaskStep
  isLeft: boolean
  hidesSummary: boolean
}) {
  const look = status === 'done' ? null : LOOKS[status]
  return (
    <Mark
      stamp={
        look ? (
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            className="size-4.5 fill-current"
            style={{ color: `light-dark(${look.light}, ${look.dark})` }}
          >
            <path d={look.icon} fillRule="evenodd" />
          </svg>
        ) : (
          <Icon name="check" className="size-4.5 text-soft" />
        )
      }
    >
      {by && <p className="lettering-label text-sm text-soft">{by.label}</p>}
      <div className="flex items-baseline justify-between gap-4">
        <p className="wrap-break-word min-w-0 font-[560]">{title}</p>
        {/* In the simulated ones it is nothing, and a column of zeros says nothing. */}
        {costUsd > 0 && <p className="shrink-0 text-sm text-soft tabular-nums">{money(costUsd)}</p>}
      </div>
      {look && (
        <p style={{ color: `light-dark(${look.light}, ${look.dark})` }}>
          {isLeft ? 'Se quedó a medias' : STEP_STATE[status]}
        </p>
      )}
      {summary && !hidesSummary && (
        <p className="wrap-break-word whitespace-pre-line text-soft">{summary}</p>
      )}
      {hasContext && (
        <Link
          to="/tareas/$taskId"
          params={{ taskId }}
          search={{ paso: id }}
          className="text-mat text-sm underline-offset-4 hover:underline pointer-coarse:inline-block pointer-coarse:py-3"
        >
          Qué sabía cuando lo hizo
          <span className="sr-only">
            {by && `, ${by.label}`}: {title}
          </span>
        </Link>
      )}
    </Mark>
  )
}

function Answered({ question: { text, answer } }: { question: Question }) {
  return (
    <Mark stamp={<Icon name="person" className="size-4.5 text-soft" />}>
      {answer && <p className="lettering-label text-sm text-soft">{answer.by.label}</p>}
      <p className="font-[560]">{answer ? 'Contestar al orquestador' : 'Se quedó sin contestar'}</p>
      <p className="wrap-break-word text-soft">
        «{text}» {answer && <span className="text-ink">{said(answer)}</span>}
      </p>
    </Mark>
  )
}
const said = ({ label, text }: NonNullable<Question['answer']>) =>
  [label, text].filter(Boolean).join('. ')
