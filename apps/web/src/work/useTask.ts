import type { TaskCard, TaskDetail } from '@office/contracts/api'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import type { ApiCallError } from '../api/client.ts'
import { read } from '../api/queries.ts'
import { when } from '../format.ts'
import { announce } from '../ui/index.ts'

export const taskQuery = (taskId: string) => read('getTask', { params: { taskId } })

/** The server says the same of what there is not and of what cannot be read, on purpose. */
export const isKept = (error: ApiCallError | null) =>
  error?.code === 'not_found' || error?.code === 'forbidden'

/**
 * When it was asked for. Of one that has come out of another, never: the other one says when it was asked for too,
 * and when the only thing in between is what somebody answered, that is how long they took (section 12).
 */
export const askedAt = ({ parentTaskId, createdAt }: TaskCard) =>
  parentTaskId === null ? when(createdAt) : null

/** One that has stopped being readable is not kept on the screen, although it had already come. */
export function useTask(taskId: string) {
  const { data, error, refetch } = useQuery(taskQuery(taskId))
  const isHidden = isKept(error)
  return {
    detail: isHidden ? undefined : data,
    isHidden,
    failure: error && !isHidden && !data ? { error, onRetry: () => void refetch() } : null,
  }
}
export type Task = ReturnType<typeof useTask>

/** The one that it came out of. It has to be asked for, and may not be readable. */
export function useMother({ parentTaskId }: TaskCard) {
  const { data, error } = useQuery({
    ...taskQuery(parentTaskId ?? ''),
    enabled: parentTaskId !== null,
  })
  const isHidden = isKept(error)
  return { isHidden, card: isHidden ? null : (data?.task ?? null) }
}

const NEWS: Partial<Record<TaskDetail['task']['status'], string>> = {
  waiting_approval: 'La tarea espera un permiso.',
  stuck: 'La tarea se ha atascado.',
  budget_stopped: 'La tarea se ha parado por dinero.',
  done: 'La tarea ha terminado.',
  failed: 'La tarea no ha salido.',
  cancelled: 'La tarea se ha cancelado.',
}

/**
 * Tells whoever cannot see it what asks for somebody and how it ends. Not each step: with several agents at
 * work nothing else could be heard. How it was when it opened is no news.
 */
export function useTaskNews(detail: TaskDetail | undefined) {
  const last = useRef<string | null>(null)
  const question = detail?.questions.find(({ status }) => status === 'pending')
  const status = detail?.task.status
  const text = question
    ? `El orquestador pregunta: ${question.text}`
    : ((status && NEWS[status]) ?? '')
  const key = detail && `${detail.task.id} ${question?.id ?? status}`
  useEffect(() => {
    if (!key) return
    const isOther = last.current !== null && last.current !== key
    // From one task to another nothing has happened: it is only that somebody looks at another one.
    const isSame = last.current?.split(' ')[0] === key.split(' ')[0]
    if (isOther && isSame && text) announce(text)
    last.current = key
  }, [key, text])
}
