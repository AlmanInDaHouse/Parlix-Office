import type { Session } from '@office/contracts/api'
import type { OrgTx } from '../../db/index.ts'

/**
 * What has to be known of the task that an action is for. Work is done with this module and not the other way
 * round, so whoever starts the server takes it here.
 */
export interface TasksOfActions {
  /**
   * Takes the task, with everybody who has something to do with it, before `change` touches any of its actions:
   * everything that changes one goes through here first. Afterwards it leaves all of them saying how things are
   * now, and has the task go on. `isOver` is that it was already closed, and then nobody wants what it asked for.
   */
  change<T>(tx: OrgTx, taskId: string, change: (isOver: boolean) => Promise<T>): Promise<T>
  /** What these are called, of those that somebody can read. */
  titles(tx: OrgTx, session: Session, taskIds: readonly string[]): Promise<Map<string, string>>
}
