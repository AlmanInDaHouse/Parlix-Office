import type { QuestionAnswer } from '@office/contracts/api'
import { create } from 'zustand'
import type { ApiCallError } from '../api/client.ts'

/**
 * What somebody is writing to the orchestrator. It is the same in the office and in the list of tasks, so going
 * from one to another in the middle of a sentence does not lose it. It lives as long as the page, and is not kept.
 */
interface Draft {
  text: string
  isSending: boolean
  /** How it went the last time it was sent, while it has not been sent again. */
  failure: ApiCallError | null
}
export const useDraft = create<Draft>(() => ({
  text: '',
  isSending: false,
  failure: null,
}))

/** What somebody is answering to a question of the orchestrator. */
export interface Answering {
  /** With its name: once the question is answered, it does not say any more what there was to choose from. */
  chosen: { id: string; label: string } | null
  text: string
  /** It is on its way. Until it comes back nobody knows whose the answer is that the task has now. */
  isSending: boolean
  failure: ApiCallError | null
}
const NOTHING: Answering = { chosen: null, text: '', isSending: false, failure: null }

/**
 * By question, and apart from its form: the form goes when somebody else answers, when a link is followed or when
 * the panel is closed, and what this person had written does not go with it.
 */
export const useAnswers = create<Record<string, Answering>>(() => ({}))
export const useAnswer = (questionId: string) => useAnswers((all) => all[questionId] ?? NOTHING)

export const keepAnswer = (questionId: string, change: Partial<Answering>) =>
  useAnswers.setState((all) => ({
    [questionId]: { ...(all[questionId] ?? NOTHING), ...change },
  }))

export const dropAnswer = (questionId: string) =>
  useAnswers.setState(
    (all) => Object.fromEntries(Object.entries(all).filter(([id]) => id !== questionId)),
    true,
  )

const squeezed = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim()
/** Whether they say the same. The server tidies up what it is given, so the spaces do not count. */
export const isSameAnswer = (
  { chosen, text }: Answering,
  answer: Pick<QuestionAnswer, 'optionId' | 'text'>,
) =>
  squeezed(text) === squeezed(answer.text) &&
  (answer.optionId === null || chosen?.id === answer.optionId)
