import type { OrchestratorPlan, Review } from '@office/contracts'
import type { ActionSoFar } from '../approvals/index.ts'
import { TURNS } from './steps.ts'
import type { StepRow, TaskRow, WorkDone } from './tables.ts'

/** Each time somebody answers, or a task that came out of this one ends, there is another plan. */
export const PLANS_MAX = 8
/** The first time and, if it does not pass, once more. */
const GOES_MAX = 2

/** What comes next in a task. */
export type Move =
  /** Somebody has it: an agent, a person or another task. */
  | { do: 'wait' }
  | { do: 'plan' }
  /** `again` is how it went the first time. */
  | { do: 'work'; plan: StepRow; position: number; again: StepRow | null }
  | { do: 'review'; of: StepRow }
  | { do: 'close'; status: 'done' | 'failed' }

export interface TaskSoFar {
  steps: readonly StepRow[]
  /** Whether a question is waiting for its answer. */
  isAsking: boolean
  /** What has come out of it. */
  daughters: readonly Pick<TaskRow, 'closedAt' | 'takenInStepId'>[]
  /** What its steps have asked to do outside the company. */
  actions: readonly Pick<ActionSoFar, 'stepId' | 'state'>[]
  /** Whether that agent is still here: it may have been deleted since it was planned. */
  isHere(agentId: string): boolean
}

/**
 * The only place that says how a task goes on. It looks at what has been done and nowhere else, so whoever
 * takes up a task left half way, also in another flow, goes on from the same point.
 */
export function nextMove({ steps, isAsking, daughters, actions, isHere }: TaskSoFar): Move {
  if (isAsking || steps.some(({ kind, finishedAt }) => TURNS.includes(kind) && !finishedAt)) {
    return { do: 'wait' }
  }
  const plan = steps.findLast(({ kind }) => kind === 'plan')
  if (!plan) return { do: 'plan' }
  const decided = plan.status === 'done' ? (plan.outcome as OrchestratorPlan) : null

  /**
   * A mother is not closed with a daughter open, however it has gone. Nor is any task with something that somebody
   * has to approve, or that is about to be done: whoever proposed it has gone on, and the one that waits is this.
   */
  const isWaited =
    daughters.some(({ closedAt }) => closedAt === null) ||
    actions.some(({ state }) => state === 'pending' || state === 'let')
  const close = (status: 'done' | 'failed'): Move =>
    isWaited ? { do: 'wait' } : { do: 'close', status }
  const planAgain = (): Move =>
    steps.filter(({ kind }) => kind === 'plan').length < PLANS_MAX
      ? { do: 'plan' }
      : close('failed')

  if (!decided) return close('failed')
  // It has been answered, or it would be waiting.
  if (decided.decision === 'ask') return planAgain()
  for (const [position, { agentId }] of decided.steps.entries()) {
    const goes = goesOf(steps, plan.id, position)
    const last = goes.at(-1)
    if (!last) return isHere(agentId) ? { do: 'work', plan, position, again: null } : planAgain()
    if (last.status !== 'done') {
      // The first time there is something to go on with, although it was not good enough.
      if (goes.length === 1) return close('failed')
      continue
    }
    const review = reviewOf(steps, last)
    if (!review) return { do: 'review', of: last }
    const isWrong = review.status === 'done' && !(review.outcome as Review).ok
    if (isWrong && goes.length < GOES_MAX && isHere(agentId)) {
      return { do: 'work', plan, position, again: last }
    }
  }
  if (isWaited) return { do: 'wait' }
  // What they have left done may change what there is to do.
  if (daughters.some(({ takenInStepId }) => takenInStepId === null)) return planAgain()
  return close('done')
}

/** Each time that somebody has done a part of a plan. */
export const goesOf = (steps: readonly StepRow[], planStepId: string, position: number) =>
  steps.filter(
    (step) =>
      step.kind === 'work' && step.planStepId === planStepId && step.planPosition === position,
  )

export const reviewOf = (steps: readonly StepRow[], { id }: Pick<StepRow, 'id'>) =>
  steps.find(({ reviewsStepId }) => reviewsStepId === id)

/** What was wrong. A review that could not be done says that. */
export function problemsIn({ status, outcome, summary }: StepRow): string[] {
  if (status !== 'done') return [summary ?? 'No se ha podido revisar.']
  const { ok, problems } = outcome as Review
  return ok ? [] : problems
}

/** What is good of all that has been done: of each part, the last time, with what is still wrong in it. */
export interface PartDone {
  step: StepRow
  result: WorkDone
  problems: string[]
  /** What it asked to do outside the company and has not been done, with why. */
  undone: string[]
}

export function partsDone(
  steps: readonly StepRow[],
  actions: readonly Pick<ActionSoFar, 'stepId' | 'label' | 'why'>[],
): PartDone[] {
  return steps.flatMap((plan) => {
    if (plan.kind !== 'plan' || plan.status !== 'done') return []
    const parts = (plan.outcome as OrchestratorPlan).steps
    return [...parts.keys()].flatMap((position) => {
      const step = goesOf(steps, plan.id, position).findLast(({ status }) => status === 'done')
      if (!step) return []
      const review = reviewOf(steps, step)
      return {
        step,
        result: step.outcome as WorkDone,
        problems: review ? problemsIn(review) : [],
        undone: actions.flatMap(({ stepId, label, why }) =>
          stepId === step.id && why !== null ? [`No se ha hecho «${label}». ${why}`] : [],
        ),
      }
    })
  })
}
