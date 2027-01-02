import { can, type Question } from '@office/contracts/api'
import { eq } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import type { OrgContext } from '../../http/context.ts'
import { departmentsOf, hasAskedForIt } from './read.ts'
import { type TaskRow, task } from './tables.ts'

// What somebody can do with a task that they can read. Whoever is going to do it and «te esperan» ask the same: what
// is shown to somebody is what they can solve.

type Who = Pick<OrgContext, 'session'>

/** Reading it is not enough: whoever only looks at how things are done does not decide which ones go on. */
export const mayManage = async (tx: OrgTx, context: Who, row: Pick<TaskRow, 'id'>) =>
  can(context.session, 'tasks.request') || (await hasAskedForIt(tx, context, row))

/** Whoever asked for it can say what it was about, and only who can give work, whose it is. */
export const mayAnswer = async (
  tx: OrgTx,
  context: Who,
  row: Pick<TaskRow, 'id'>,
  about: Question['about'],
) =>
  can(context.session, 'tasks.request') ||
  (about === 'information' && (await hasAskedForIt(tx, context, row)))

/**
 * It goes on top of every limit per task: the one of the company and those of each department. So whoever gives
 * it has to be able to change the budget of all those that this one and what has come out of it go through.
 */
export async function mayGiveMore(tx: OrgTx, { session }: Who, payerId: string): Promise<boolean> {
  const daughters = await tx
    .select({ id: task.id })
    .from(task)
    .where(eq(task.parentTaskId, payerId))
  const ids = [payerId, ...daughters.map(({ id }) => id)]
  const departments = [...(await departmentsOf(tx, ids)).values()].flat()
  const isAll = departments.length > 0 && departments.every((id) => can(session, 'budget.edit', id))
  return isAll || can(session, 'budget.edit')
}
