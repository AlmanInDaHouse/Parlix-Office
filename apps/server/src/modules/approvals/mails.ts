import { eq, inArray, sql } from 'drizzle-orm'
import { isHalted, isPlaceHalted, readHeartbeats } from '../agents/index.ts'
import type { ActionOfMail, ActionsOfMail } from '../comms/index.ts'
import { decidableBy } from './list.ts'
import { action } from './tables.ts'

/** What `comms` has to know of the action that a mail comes from. It cannot ask for it: see its `facts.ts`. */
export const actionsOfMail: ActionsOfMail = {
  isDecidable: (session, actionId) =>
    sql`EXISTS (SELECT FROM ${action} WHERE ${eq(action.id, actionId)} AND ${decidableBy(session)})`,

  async of(tx, actionIds) {
    const all = new Map<string, ActionOfMail>()
    if (actionIds.length === 0) return all
    const { id, agentId, departmentId } = action
    const rows = await tx
      .select({ id, agentId, departmentId })
      .from(action)
      .where(inArray(id, [...actionIds]))
    const here = await readHeartbeats(tx)
    // Almost all of them are of one agent.
    const known = new Map<string, boolean>()
    for (const row of rows) {
      const isHere = here.has(row.agentId)
      const of = `${row.agentId} ${row.departmentId}`
      const isStopped =
        known.get(of) ??
        (isHere ? await isHalted(tx, row.agentId) : await isPlaceHalted(tx, row.departmentId))
      known.set(of, isStopped)
      all.set(row.id, { departmentId: row.departmentId, isHere, isStopped })
    }
    return all
  },
}
