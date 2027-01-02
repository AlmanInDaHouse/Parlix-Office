import type { Question, TaskDetail, TaskStep } from '@office/contracts/api'

export type Passage =
  { type: 'step'; id: string; step: TaskStep } | { type: 'answer'; id: string; question: Question }

/**
 * What has been done and what has been answered, in the order in which it happened. With the hours it is put in
 * order and no more: none of them is shown next to another, because from two in a row anyone could tell how long
 * somebody took to answer (section 12).
 */
export function storyOf({ steps, questions }: Pick<TaskDetail, 'steps' | 'questions'>): Passage[] {
  const story: Passage[] = steps.map((step) => ({ type: 'step', id: step.id, step }))
  for (const question of questions) {
    if (question.status === 'pending') continue
    const at = question.answer?.at
    // Before the first thing that was done once it had been answered. One that nobody answered goes at the end.
    const next = at
      ? story.findIndex(
          (passage) =>
            passage.type === 'step' &&
            passage.step.startedAt !== null &&
            passage.step.startedAt >= at,
        )
      : -1
    story.splice(next < 0 ? story.length : next, 0, { type: 'answer', id: question.id, question })
  }
  return story
}
