import type { OrchestratorPlan, Review } from '@office/contracts'
import type { ActionSoFar } from '../approvals/index.ts'
import type { MailSoFar } from '../comms/index.ts'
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
  /** Reading what a client has written, or answering it. `again` is the same as below. */
  | { do: 'read'; mailId: string }
  | { do: 'reply'; mailId: string; again: StepRow | null }
  /** Nobody can do what comes next, and a person has to get to know why. */
  | { do: 'leave'; why: string }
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
  /** What a client has written, when the task is about that. */
  mail: MailInTask
  /** Whether that agent is still here: it may have been deleted since it was planned. */
  isHere(agentId: string): boolean
}

export interface MailInTask {
  /** What they have written for this task, in order. */
  mails: readonly Pick<MailSoFar, 'id' | 'reading' | 'problem'>[]
  /** Why whoever reads the address can neither read nor answer, or null. */
  nobody: string | null
  /** Why nobody answers them again without a person having a look, or null. */
  enough: string | null
}
/** The one of a task that no client has started. */
export const NO_MAIL: MailInTask = { mails: [], nobody: null, enough: null }

/**
 * The only place that says how a task goes on. It looks at what has been done and nowhere else, so whoever
 * takes up a task left half way, also in another flow, goes on from the same point.
 */
export function nextMove(soFar: TaskSoFar): Move {
  const { steps, isAsking, daughters, actions, mail, isHere } = soFar
  if (steps.some(({ kind, finishedAt }) => TURNS.includes(kind) && !finishedAt)) {
    return { do: 'wait' }
  }
  // Before anything else, and also while somebody in the company has a question to answer: it is not for the client to
  // wait for that.
  const toClient = nextWithMail(soFar)
  if (toClient) return toClient
  if (isAsking) return { do: 'wait' }
  const plan = steps.findLast(({ kind }) => kind === 'plan')
  if (!plan) {
    const isJunk = mail.mails.length > 0 && mail.mails.every(({ reading }) => !asksFor(reading))
    return isJunk ? { do: 'close', status: 'done' } : { do: 'plan' }
  }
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
  // What they have left done may change what there is to do, and so may what the client has said since.
  const isNews = mail.mails.some(
    ({ id, reading }) =>
      asksFor(reading) && (goesWith(steps, id, 'read').at(-1)?.index ?? 0) > plan.index,
  )
  if (isNews || daughters.some(({ takenInStepId }) => takenInStepId === null)) return planAgain()
  return close('done')
}

/** Whether there is something to do about it. What only wants to sell something is neither answered nor handed out. */
const asksFor = (reading: MailSoFar['reading']) => reading !== null && reading.intent !== 'junk'

/** Each time that somebody has read a mail, or answered it. */
const goesWith = (steps: readonly StepRow[], mailId: string, part: StepRow['mailPart']) =>
  steps.filter((step) => step.mailId === mailId && step.mailPart === part)

/** What there is to do with what a client has written: reading all of it, and then answering it once. */
function nextWithMail({
  steps,
  actions,
  mail: { mails, nobody, enough },
}: Pick<TaskSoFar, 'steps' | 'actions' | 'mail'>): Move | null {
  const unread = mails.find(({ reading }) => reading === null)
  if (unread) {
    const why = unread.problem ?? nobody
    return why ? { do: 'leave', why } : { do: 'read', mailId: unread.id }
  }
  const last = mails.findLast(({ reading }) => asksFor(reading))
  if (!last) return null
  const goes = goesWith(steps, last.id, 'reply')
  const again = turnedDownIn(goes, actions)
  const isAnswered = goes.length > 0 && !isLost(goes, actions) && !isTakenBack(steps, goes, actions)
  if (isAnswered && !again) return null
  const why = nobody ?? enough
  return why ? { do: 'leave', why } : { do: 'reply', mailId: last.id, again }
}

/** Whoever was going to answer is not here any more, and had not asked for anything: whoever reads it now does it. */
const isLost = (goes: readonly StepRow[], actions: TaskSoFar['actions']) => {
  const last = goes.at(-1)
  return last?.status === 'failed' && !actions.some(({ stepId }) => stepId === last.id)
}

/**
 * They wrote again, which takes back what was going to be answered, and that has turned out to ask for nothing: what
 * they had asked for before is still to be answered. Once for each time that they write.
 */
const isTakenBack = (
  steps: readonly StepRow[],
  goes: readonly StepRow[],
  actions: TaskSoFar['actions'],
) => {
  const last = goes.at(-1)
  return (
    last !== undefined &&
    steps.some(({ mailPart, index }) => mailPart === 'read' && index > last.index) &&
    !actions.some(({ stepId }) => stepId === last.id)
  )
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
  for (const plan of steps) {
    if (plan.kind !== 'plan' || plan.status !== 'done') continue
    for (const [position, { agentId }] of (plan.outcome as OrchestratorPlan).steps.entries()) {
      const again = turnedDownIn(goesOf(steps, plan.id, position), actions)
      if (again && isHere(agentId)) return { do: 'work', plan, position, again }
    }
  }
  return null
}

/** The last time of these, when it has to be done again because of that. */
function turnedDownIn(goes: readonly StepRow[], actions: TaskSoFar['actions']): StepRow | null {
  const has = ({ id }: StepRow, ...states: ActionSoFar['state'][]) =>
    actions.some(({ stepId, state }) => stepId === id && states.includes(state))
  const rejected = goes.filter((go) => has(go, 'rejected'))
  const last = goes.at(-1)
  const isFirst = rejected.length === 1 && rejected[0] === last
  return last && isFirst && last.status === 'done' && !has(last, 'pending', 'let') ? last : null
}

/** Each time that somebody has done a part of a plan. */
export const goesOf = (steps: readonly StepRow[], planStepId: string, position: number) =>
  steps.filter(
    (step) =>
      step.kind === 'work' && step.planStepId === planStepId && step.planPosition === position,
  )

/** The other times that somebody has done the same part, before this one. */
export function goesBefore(
  steps: readonly StepRow[],
  {
    index,
    planStepId,
    planPosition,
    mailId,
    mailPart,
  }: Pick<StepRow, 'index' | 'planStepId' | 'planPosition' | 'mailId' | 'mailPart'>,
): StepRow[] {
  const isBefore = (go: StepRow) => go.index < index
  if (mailId !== null) return goesWith(steps, mailId, mailPart).filter(isBefore)
  if (planStepId === null || planPosition === null) return []
  return goesOf(steps, planStepId, planPosition).filter(isBefore)
}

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
    if (plan.mailPart === 'reply') return answerDone(steps, plan, actions)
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

/** What has come out of answering a mail, told once, where it was first answered. */
function answerDone(
  steps: readonly StepRow[],
  first: StepRow,
  actions: readonly Pick<ActionSoFar, 'stepId' | 'label' | 'why'>[],
): PartDone[] {
  const goes = goesWith(steps, first.mailId ?? '', 'reply')
  if (goes[0] !== first) return []
  const step = goes.findLast(({ status }) => status === 'done')
  if (!step) return []
  const isAsked = actions.some(({ stepId }) => goes.some(({ id }) => id === stepId))
  const undone = isAsked ? leftUndone(goes, actions) : [NOT_ANSWERED]
  return [{ step, result: step.outcome as WorkDone, problems: [], undone }]
}
/** Whatever its agent says of itself: it has not asked for it. */
const NOT_ANSWERED = 'No se le ha contestado al cliente.'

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
