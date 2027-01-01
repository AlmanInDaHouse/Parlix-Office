import { can, type Session } from '@office/contracts/api'
import type { OrgTx } from '../../db/index.ts'

/** Which of these tasks somebody can read. */
export type ReadableTasks = (
  tx: OrgTx,
  who: Session,
  taskIds: readonly string[],
) => Promise<Pick<ReadonlyMap<string, unknown>, 'has'>>

/** What somebody can read of what is done here, as far as these tasks go. */
export async function sightOf(
  tx: OrgTx,
  who: Session,
  readableTasks: ReadableTasks,
  taskIds: Iterable<string | null>,
) {
  /** What is of no department, or of one that is not there any more, is for who reads the whole company. */
  const department = (id: string | null | undefined) => can(who, 'work.read', id ?? null)
  const isWhole = department(null)
  const asked = new Set([...taskIds].flatMap((id) => id ?? []))
  const readable = isWhole ? null : await readableTasks(tx, who, [...asked])
  const task = (id: string) => readable?.has(id) ?? true
  return {
    isWhole,
    department,
    task,
    /**
     * How an agent is. It goes by its own department and, while it does something for a task, by that one as
     * well: whoever gets an agent from another department does not get to read what it was doing there.
     * The picture of the office and its events both ask here. If they did not agree, applying the events to
     * the picture would not give the next one.
     */
    state: (departmentId: string | null | undefined, taskId: string | null) =>
      department(departmentId) && (taskId === null || task(taskId)),
  }
}
