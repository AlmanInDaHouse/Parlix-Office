import type { Session, TaskStatus } from '@office/contracts/api'
import type { SQL } from 'drizzle-orm'
import type { PgColumn } from 'drizzle-orm/pg-core'
import type { OrgTx } from '../../db/index.ts'

// What has to be known of the actions and the tasks that a mail has to do with. Both are done with this module and not
// the other way round, so whoever starts the server takes it here.

export interface ActionOfMail {
  /** Whoever decides there decides about what comes from it. None: whoever decides for the whole company. */
  departmentId: string | null
  /** Whether its agent is still in the company. One that is not will never be let go on. */
  isHere: boolean
  /** Whether somebody has stopped that agent or, when it is not here, the place where it was. */
  isStopped: boolean
}

export interface ActionsOfMail {
  /** Whether somebody can decide about the action of a row, for lists, which ask it of many at once. */
  isDecidable(session: Session, actionId: PgColumn): SQL
  of(tx: OrgTx, actionIds: readonly string[]): Promise<Map<string, ActionOfMail>>
}

export interface TasksOfMails {
  statuses(tx: OrgTx, taskIds: readonly string[]): Promise<Map<string, TaskStatus>>
  /** What these are called, of those that somebody can read. */
  titles(tx: OrgTx, session: Session, taskIds: readonly string[]): Promise<Map<string, string>>
}

export interface MailFacts {
  actions: ActionsOfMail
  tasks: TasksOfMails
}

export const isOver = (status: TaskStatus | undefined) =>
  status !== undefined && ['done', 'failed', 'cancelled'].includes(status)
