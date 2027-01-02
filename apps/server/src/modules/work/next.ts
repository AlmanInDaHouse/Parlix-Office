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
  /** `again` is how it went the last time, when somebody has found something wrong with it. */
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
  const again = turnedDown({ steps, actions, isHere })
  if (again) return again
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
    if (isWrong(review) && goes.length < GOES_MAX && isHere(agentId)) {
      return { do: 'work', plan, position, again: last }
    }
  }
  if (isWaited) return { do: 'wait' }
  // What they have left done may change what there is to do.
  if (daughters.some(({ takenInStepId }) => takenInStepId === null)) return planAgain()
  return close('done')
}

/**
 * A part of which somebody has turned down something that it wanted to do outside the company, for whoever did it to
 * ask for something else. It waits until the rest of what that time had asked for is decided, and it happens once:
 * whatever they turn down afterwards is left undone. It may be of a plan that is not the last one.
 */
function turnedDown({
  steps,
  actions,
  isHere,
}: Pick<TaskSoFar, 'steps' | 'actions' | 'isHere'>): Move | null {
  const has = ({ id }: StepRow, ...states: ActionSoFar['state'][]) =>
    actions.some(({ stepId, state }) => stepId === id && states.includes(state))
  for (const plan of steps) {
    if (plan.kind !== 'plan' || plan.status !== 'done') continue
    for (const [position, { agentId }] of (plan.outcome as OrchestratorPlan).steps.entries()) {
      const rejected = goesOf(steps, plan.id, position).filter((go) => has(go, 'rejected'))
      const last = goesOf(steps, plan.id, position).at(-1)
      const isFirst = rejected.length === 1 && rejected[0] === last
      if (!last || !isFirst || last.status !== 'done' || has(last, 'pending', 'let')) continue
      if (isHere(agentId)) return { do: 'work', plan, position, again: last }
    }
  }
  return null
}

/** Each time that somebody has done a part of a plan. */
export const goesOf = (steps: readonly StepRow[], planStepId: string, position: number) =>
  steps.filter(
    (step) =>
      step.kind === 'work' && step.planStepId === planStepId && step.planPosition === position,
  )

/** The other times that somebody has done the same part, before this one. */
export const goesBefore = (
  steps: readonly StepRow[],
  { index, planStepId, planPosition }: Pick<StepRow, 'index' | 'planStepId' | 'planPosition'>,
) =>
  planStepId === null || planPosition === null
    ? []
    : goesOf(steps, planStepId, planPosition).filter((go) => go.index < index)

/** Whether it has been looked at and is not good enough. One that could not be done says nothing of it. */
export const isWrong = ({ status, outcome }: Pick<StepRow, 'status' | 'outcome'>) =>
  status === 'done' && !(outcome as Review).ok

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
      const goes = goesOf(steps, plan.id, position)
      const step = goes.findLast(({ status }) => status === 'done')
      if (!step) return []
      const review = reviewOf(steps, step)
      return {
        step,
        result: step.outcome as WorkDone,
        problems: review ? problemsIn(review) : [],
        undone: leftUndone(goes, actions),
      }
    })
  })
}

/** What these asked for and has not been done, unless it was asked for again the next time. */
function leftUndone(
  goes: readonly StepRow[],
  actions: readonly Pick<ActionSoFar, 'stepId' | 'label' | 'why'>[],
): string[] {
  const askedIn = ({ id }: StepRow) => actions.filter(({ stepId }) => stepId === id)
  const lines = goes.flatMap((go, index) => {
    const later = new Set(goes.slice(index + 1).flatMap((next) => askedIn(next).map(labelOf)))
    return askedIn(go).flatMap(({ label, why }) =>
      why === null || later.has(label) ? [] : [`No se ha hecho «${label}». ${why}`],
    )
  })
  return [...new Set(lines)]
}
const labelOf = ({ label }: Pick<ActionSoFar, 'label'>) => label
