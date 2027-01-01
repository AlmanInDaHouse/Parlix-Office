import { can, type Question, type Session, type TaskCard } from '@office/contracts/api'

/**
 * What whoever is looking can do with a task. Only to show or hide things: the server looks at it again, and it
 * is the one that knows. They are here together because all of the screens have to say the same.
 */
type Who = Pick<Session, 'grants' | 'user'>

const isAskedBy = ({ user }: Who, task: Pick<TaskCard, 'requestedBy'> | null) =>
  task?.requestedBy.type === 'user' && task.requestedBy.id === user.id

/** What comes out of a task is also of whoever asked for that one, `mother`, when it can be read. */
const hasAsked = (who: Who, task: TaskCard, mother: TaskCard | null) =>
  isAskedBy(who, task) || isAskedBy(who, mother)

/** Cancelling it, or going on with one that has stopped. */
export const hasSay = (who: Who, task: TaskCard, mother: TaskCard | null) =>
  can(who, 'tasks.request') || hasAsked(who, task, mother)

/** What is missing may only be known by whoever asked. Whose work it is, is up to whoever hands it out. */
export const mayAnswer = (
  who: Who,
  { about }: Pick<Question, 'about'>,
  task: TaskCard,
  mother: TaskCard | null,
) => can(who, 'tasks.request') || (about === 'information' && hasAsked(who, task, mother))

/** It goes over the limits of every department the task goes through, so it takes the budget of all of them. */
export const mayGiveMore = (who: Who, departmentIds: readonly string[]) =>
  can(who, 'budget.edit') ||
  (departmentIds.length > 0 && departmentIds.every((id) => can(who, 'budget.edit', id)))

/**
 * Whether it gets the red pencil in a list: only if it is this person who can get it going. When a card is not
 * enough to know it, it does not: in the task itself it is known.
 */
export function waitsForMe(who: Who, task: TaskCard) {
  switch (task.status) {
    case 'waiting_person':
      return can(who, 'tasks.request')
    case 'stuck':
      return hasSay(who, task, null)
    case 'budget_stopped':
      return hasSay(who, task, null) && mayGiveMore(who, task.departmentIds)
    default:
      return false
  }
}
