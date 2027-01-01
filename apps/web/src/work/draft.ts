import type { QuestionAnswer } from '@office/contracts/api'
import { create } from 'zustand'
import type { ApiCallError } from '../api/client.ts'
import { draftsOf, isSameText } from '../drafts.ts'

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
/** By question. */
export const {
  useAll: useAnswers,
  useOne: useAnswer,
  keep: keepAnswer,
  drop: dropAnswer,
} = draftsOf<Answering>({ chosen: null, text: '', isSending: false, failure: null })

/** Whether they say the same. */
export const isSameAnswer = (
  { chosen, text }: Answering,
  answer: Pick<QuestionAnswer, 'optionId' | 'text'>,
) => isSameText(text, answer.text) && (answer.optionId === null || chosen?.id === answer.optionId)
