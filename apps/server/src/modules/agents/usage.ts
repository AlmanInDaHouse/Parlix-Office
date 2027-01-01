import type { Usage } from '@office/contracts/api'
import { and, count, desc, eq, gte, inArray, lt, or, type SQL, sql } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { reachOf } from '../../http/api.ts'
import type { OrgContext } from '../../http/context.ts'
import { invalid } from './failures.ts'
import { type AgentRow, readPolicies } from './policy.ts'
import { usage } from './tables.ts'

/** The day is the one of Madrid for every company. One for each needs a change in the contract. */
const ZONE = 'Europe/Madrid'
const startOfDay = (at: Date) => sql`date_trunc('day', ${at.toISOString()}::timestamptz, ${ZONE})`

const usdWhere = (condition: SQL | undefined) =>
  sql<number>`coalesce(sum(${usage.usd}) FILTER (WHERE ${condition}), 0)`.mapWith(Number)
const total = sql<number>`coalesce(sum(${usage.usd}), 0)`.mapWith(Number)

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

/** What each agent has spent today. The ones that have spent nothing are not there. */
export async function readSpentToday(tx: OrgTx, at: Date): Promise<Map<string, number>> {
  const rows = await tx
    .select({ agentId: usage.agentId, usd: total })
    .from(usage)
    .where(gte(usage.at, startOfDay(at)))
    .groupBy(usage.agentId)
  return new Map(rows.map(({ agentId, usd }) => [agentId, usd]))
}

/** What each of these steps has cost, with what is set aside for a call that has not finished. */
export async function costOfSteps(
  tx: OrgTx,
  stepIds: readonly string[],
): Promise<Map<string | null, number>> {
  if (stepIds.length === 0) return new Map()
  const rows = await tx
    .select({ stepId: usage.stepId, usd: total })
    .from(usage)
    .where(inArray(usage.stepId, [...stepIds]))
    .groupBy(usage.stepId)
  return new Map(rows.map(({ stepId, usd }) => [stepId, usd]))
}

/** What a task has cost, with the ones that have come out of it when it is the one that pays. */
export async function costOfTask(
  tx: OrgTx,
  { id, isPayer }: { id: string; isPayer: boolean },
): Promise<number> {
  const [row] = await tx
    .select({ usd: total })
    .from(usage)
    .where(eq(isPayer ? usage.budgetTaskId : usage.taskId, id))
  return row?.usd ?? 0
}

/** More than a year at once is not a question, it is an export. */
const DAYS_MAX = 366
const DAYS_BY_DEFAULT = 30

interface Period {
  from: Date
  /** Not included. */
  to: Date
  /** The days it touches, as `YYYY-MM-DD`. */
  days: string[]
}

/**
 * What agents have cost, in the departments that whoever asks can look into. By day, department, agent
 * and model, and by nothing else: there is nobody in the table, nor who asked for each thing (section
 * 12). Without saying when, the last thirty days.
 */
export async function readUsage(
  tx: OrgTx,
  context: Pick<OrgContext, 'session'>,
  asked: { from?: string | undefined; to?: string | undefined },
  at = new Date(),
): Promise<Usage> {
  const reach = reachOf(context, 'audit.read')
  const { from, to, days } = await periodOf(tx, asked, at)
  const isAsked = and(
    gte(usage.at, from),
    lt(usage.at, to),
    reach ? inArray(usage.departmentId, reach) : undefined,
  )
  const cost = { usd: total, calls: count() }
  const mostFirst = [desc(total), desc(count())]

  const day = sql<string>`to_char(${usage.at} AT TIME ZONE ${ZONE}, 'YYYY-MM-DD')`
  const byDay = await tx.select({ day, usd: total }).from(usage).where(isAsked).groupBy(sql`1`)
  const spent = new Map(byDay.map((row) => [row.day, row.usd]))
  const [all] = await tx.select({ usd: total }).from(usage).where(isAsked)
  const [today] = await tx
    .select({ usd: total })
    .from(usage)
    .where(gte(usage.at, startOfDay(at)))
  const { organization } = await readPolicies(tx)

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    totalUsd: all?.usd ?? 0,
    // Of the whole company for everybody: it is the limit that stops all of them.
    today: { spentUsd: today?.usd ?? 0, limitUsd: organization.perDayUsd },
    byDay: days.map((day) => ({ day, usd: spent.get(day) ?? 0 })),
    byDepartment: await tx
      .select({ departmentId: usage.departmentId, ...cost })
      .from(usage)
      .where(isAsked)
      .groupBy(usage.departmentId)
      .orderBy(...mostFirst, usage.departmentId),
    byAgent: await tx
      .select({ agentId: usage.agentId, ...cost })
      .from(usage)
      .where(isAsked)
      .groupBy(usage.agentId)
      .orderBy(...mostFirst, usage.agentId),
    byModel: await tx
      .select({
        model: usage.model,
        inputTokens: sql<number>`sum(${usage.inputTokens})`.mapWith(Number),
        outputTokens: sql<number>`sum(${usage.outputTokens})`.mapWith(Number),
        ...cost,
      })
      .from(usage)
      .where(isAsked)
      .groupBy(usage.model)
      .orderBy(...mostFirst, usage.model),
  }
}

/** Nothing was spent before, and further away the years are not even written in the same way. */
const [EARLIEST, LATEST] = [Date.UTC(2000, 0), Date.UTC(3000, 0)]

/** The clock changes twice a year, so where each day starts is for Postgres to say. */
async function periodOf(
  tx: OrgTx,
  asked: { from?: string | undefined; to?: string | undefined },
  at: Date,
): Promise<Period> {
  for (const field of ['from', 'to'] as const) {
    if (asked[field] === undefined) continue
    const moment = Date.parse(asked[field])
    if (!(moment >= EARLIEST && moment <= LATEST)) {
      throw invalid(field, 'Esa fecha queda demasiado lejos.')
    }
  }
  const today = sql`(${at.toISOString()}::timestamptz AT TIME ZONE ${ZONE})::date`
  const { rows } = await tx.execute<{ from: number; to: number; first: string; days: number }>(sql`
    SELECT
      (extract(epoch FROM "from") * 1000)::float8 AS "from",
      (extract(epoch FROM "to") * 1000)::float8 AS "to",
      to_char(first, 'YYYY-MM-DD') AS first,
      last - first + 1 AS days
    FROM (
      SELECT "from", "to",
        ("from" AT TIME ZONE ${ZONE})::date AS first,
        (("to" - interval '1 microsecond') AT TIME ZONE ${ZONE})::date AS last
      FROM (
        SELECT
          coalesce(${asked.from ?? null}::timestamptz,
            (${today} - ${DAYS_BY_DEFAULT - 1}::int)::timestamp AT TIME ZONE ${ZONE}) AS "from",
          coalesce(${asked.to ?? null}::timestamptz,
            (${today} + 1)::timestamp AT TIME ZONE ${ZONE}) AS "to"
      ) AS asked
    ) AS period`)
  const [period] = rows
  if (!period) throw new Error('No se sabe de qué días se pregunta')
  if (period.from >= period.to) throw invalid('to', 'Tiene que ser después del principio.')
  if (period.days > DAYS_MAX) throw invalid('from', 'Como mucho, un año de una vez.')
  const first = Date.parse(period.first)
  const days = Array.from({ length: period.days }, (_, index) =>
    new Date(first + index * 86_400_000).toISOString().slice(0, 10),
  )
  return { from: new Date(period.from), to: new Date(period.to), days }
}
