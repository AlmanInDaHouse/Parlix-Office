import { randomUUID } from 'node:crypto'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { type Database, insist, isOutage, type OrgTx } from '../db/index.ts'
import type { AsJson } from '../flows/index.ts'
import { flow, flowStep } from '../flows/tables.ts'
import { reasonsOf } from '../report.ts'

/** Which flow it is. */
export interface Place {
  readonly orgId: string
  readonly name: string
  readonly id: string
}

/** What a step gave, or that it failed. */
export interface Done {
  readonly name: string
  readonly failed: boolean
  readonly result?: unknown
}

export const OPEN = inArray(flow.state, ['waiting', 'running'])

/** Somebody else has taken up the flow, or has closed it. This one has nothing more to say about it. */
export class NotOurs extends Error {}

/** The right to write about a flow. It lasts until somebody else takes it up. */
export interface Claim {
  readonly place: Place
  /** What its steps had given when it was taken up, by their number. */
  readonly done: ReadonlyMap<number, Done>
  /** Fails if it is not ours any more. */
  check(): Promise<void>
  /** Saves what a step changes together with what it gives. It only fails if the change does. */
  save(number: number, name: string, change: (tx: OrgTx) => Promise<unknown>): Promise<Done>
  /** Saves that a step has failed. */
  fail(number: number, name: string): Promise<Done>
  /** Saves whether somebody woke it, and that by now it has heard everybody. */
  hear(number: number, name: string, isWoken: boolean): Promise<Done>
  /** The flow is over, and with it what its steps gave. */
  close(state: 'finished' | 'broken'): Promise<void>
}

/**
 * Takes up a flow, also from whoever had it, or gives null if it is over or another one of its queue has
 * the turn.
 *
 * In here only two things are for good: that it is not ours any more, and that what a step does fails. Of
 * anything else, known or not, the flow has no fault: it is tried again until it works or until `stop`.
 */
export async function claimFlow(
  database: Database,
  place: Place,
  stop: AbortSignal,
): Promise<Claim | null> {
  const { orgId, name: flowName, id } = place
  const what = `el flujo ${flowName} (${id})`
  const run = randomUUID()
  const isIt = and(eq(flow.name, flowName), eq(flow.id, id))
  const isOurs = and(isIt, OPEN, eq(flow.run, run))
  const itsSteps = and(eq(flowStep.flow, flowName), eq(flowStep.flowId, id))

  const inOrg = <T>(work: (tx: OrgTx) => Promise<T>) =>
    insist(
      what,
      () => database.withOrg(orgId, work),
      stop,
      (error) => error instanceof NotOurs,
    )

  const read = async (tx: OrgTx, number?: number) => {
    const rows = await tx
      .select({
        number: flowStep.number,
        name: flowStep.name,
        failed: flowStep.failed,
        // As text, because Drizzle reads again as JSON a text that already came from there.
        result: sql<string | null>`${flowStep.result}::text`,
      })
      .from(flowStep)
      .where(and(itsSteps, number === undefined ? undefined : eq(flowStep.number, number)))
    return new Map<number, Done>(
      rows.map(({ number, name, failed, result }) => [
        number,
        { name, failed, result: result === null ? undefined : JSON.parse(result) },
      ]),
    )
  }

  const takeUp = () =>
    database.withOrg(orgId, async (tx) => {
      const isTaken = await tx.update(flow).set({ state: 'running', run }).where(and(isIt, OPEN))
      return isTaken.rowCount ? read(tx) : null
    })
  const done = await insist(what, takeUp, stop, isQueueBusy).catch((error) => {
    if (isQueueBusy(error)) return null
    throw error
  })
  if (!done) return null

  async function mustBeOurs(tx: OrgTx) {
    if ((await tx.select({ id: flow.id }).from(flow).where(isOurs)).length === 0)
      throw new NotOurs()
  }

  /**
   * Writes a step down, or gives what is already written: whoever has it now may have got there first.
   *
   * It has to be in this order. If whoever had it before is still saving this same step, this one waits
   * here until it is known; and if the flow has gone on without this one, it is seen afterwards, although
   * by then nobody remembers its steps.
   */
  async function write(tx: OrgTx, number: number, step: Done): Promise<Done | null> {
    const { rowCount } = await tx
      .insert(flowStep)
      .values({ flow: flowName, flowId: id, number, ...step, result: asColumn(step.result) })
      .onConflictDoNothing()
    await mustBeOurs(tx)
    if (rowCount) return null
    const before = (await read(tx, number)).get(number)
    if (!before) throw new NotOurs()
    return before
  }

  return {
    place,
    done,

    check: () => inOrg(mustBeOurs),

    save(number, name, change) {
      let isItsFault = false
      return insist(
        what,
        () => {
          isItsFault = false
          return database.withOrg(orgId, async (tx) => {
            const before = await write(tx, number, { name, failed: false })
            if (before) return before
            isItsFault = true
            const result = asJson(await change(tx))
            // From here on it is ours: whatever the step had to do has gone well.
            isItsFault = false
            await tx
              .update(flowStep)
              .set({ result: asColumn(result) })
              .where(and(itsSteps, eq(flowStep.number, number)))
            return { name, failed: false, result }
          })
        },
        stop,
        (error) =>
          error instanceof NotOurs || hasHiddenAnError(error) || (isItsFault && !isOutage(error)),
      )
    },

    fail: (number, name) =>
      inOrg(async (tx) => {
        const step = { name, failed: true }
        return (await write(tx, number, step)) ?? step
      }),

    hear: (number, name, isWoken) =>
      inOrg(async (tx) => {
        const step = { name, failed: false, result: isWoken }
        const before = await write(tx, number, step)
        // Whoever calls while this is being saved waits, and wakes it again: it looks after this.
        if (isWoken) await tx.update(flow).set({ heard: flow.wake }).where(isOurs)
        return before ?? step
      }),

    close: (state) =>
      inOrg(async (tx) => {
        const { rowCount } = await tx.update(flow).set({ state }).where(isOurs)
        if (rowCount) await tx.delete(flowStep).where(itsSteps)
      }),
  }
}

/** Two of the same queue were handed over, because the one that goes first was saved later. */
const isQueueBusy = (error: unknown) =>
  [...reasonsOf(error)].some((reason) => Object(reason).constraint === 'flow_queue_turn')

/**
 * A query of the step failed and it went on as if nothing had happened, but Postgres takes nothing else in
 * that transaction. It comes out in what we ask next, and it would be the same every time.
 */
const hasHiddenAnError = (error: unknown) =>
  [...reasonsOf(error)].some((reason) => Object(reason).code === '25P02')

/** Like it will come back when it is read, so that it is the same the first time. */
const asJson = <T>(result: T): AsJson<T> =>
  result === undefined ? (result as AsJson<T>) : JSON.parse(JSON.stringify(result))
const asColumn = (result: unknown) =>
  result === undefined ? null : sql`${JSON.stringify(result)}::json`
