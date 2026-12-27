import { and, gte, or, type SQL, sql } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import type { AgentRow } from './policy.ts'
import { usage } from './tables.ts'

/** The day is the one of Madrid for every company. One for each needs a change in the contract. */
const ZONE = 'Europe/Madrid'
const startOfDay = (at: Date) => sql`date_trunc('day', ${at.toISOString()}::timestamptz, ${ZONE})`

const usdWhere = (condition: SQL | undefined) =>
  sql<number>`coalesce(sum(${usage.usd}) FILTER (WHERE ${condition}), 0)`.mapWith(Number)

/**
 * What has been spent today and in a task, by everybody, by the department and by the agent. What is set
 * aside for calls that have not finished counts as spent.
 */
export async function readSpent(
  tx: OrgTx,
  agent: Pick<AgentRow, 'id' | 'departmentId'>,
  budgetTaskId: string | null,
  at: Date,
) {
  const isToday = gte(usage.at, startOfDay(at))
  const isOfTask = sql`${usage.budgetTaskId} = ${budgetTaskId}::uuid`
  const isOfDepartment = sql`${usage.departmentId} = ${agent.departmentId}::uuid`
  const isOfAgent = sql`${usage.agentId} = ${agent.id}::uuid`
  const [sums] = await tx
    .select({
      today: usdWhere(isToday),
      departmentToday: usdWhere(and(isToday, isOfDepartment)),
      agentToday: usdWhere(and(isToday, isOfAgent)),
      task: usdWhere(isOfTask),
      departmentInTask: usdWhere(and(isOfTask, isOfDepartment)),
      agentInTask: usdWhere(and(isOfTask, isOfAgent)),
    })
    .from(usage)
    .where(or(isToday, isOfTask))
  if (!sums) throw new Error('No se ha podido sumar lo gastado')
  return sums
}
