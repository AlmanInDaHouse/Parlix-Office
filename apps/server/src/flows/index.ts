import { and, eq, inArray, sql } from 'drizzle-orm'
import type { OrgTx } from '../db/index.ts'
import { flow } from './tables.ts'

/**
 * Durable flows (ADR 003): work that may take days, and that a restart neither loses nor repeats.
 *
 * To start one, call `startFlow` in the `withOrg` transaction of the change that causes it, with the id of
 * the row that it is about: a uuid, because it ends up in the console and in the database of DBOS. The flow
 * exists if the change does, starting it twice is starting it once, and it begins as soon as it is saved.
 * It works the same from the API, which does not run flows, and from another flow.
 *
 *   await database.withOrg(orgId, async (tx) => {
 *     await tx.insert(task).values({ id, … })
 *     await startFlow(tx, taskFlow, id)
 *   })
 *
 * To write one, export a `Flow` from the index.ts of its module and add it to the list in main.ts:
 *
 *   export const taskFlow: Flow = {
 *     name: 'work.task',
 *     async run(flow, id) {
 *       await flow.withOrg('ask', (tx) => …)
 *       while (!(await flow.withOrg('look', (tx) => …))) await flow.waitForWake(86_400)
 *     },
 *   }
 *
 * After a restart it runs again from its first line, and each step that was done gives back what it gave.
 * Hence the rules:
 *
 * - Whatever changes or asks for something goes in a step.
 * - One step at a time, each with its `await`, and none within another. What can be done at once goes in
 *   the same one: `flow.step('ask both', () => Promise.all([…]))`.
 * - Which steps there are depends only on `id` and on what the ones before gave, never on the time or on
 *   chance. To change the steps of a flow that may be half way in some company, give it another name.
 * - The names say what is done, not to whom: they end up in the console.
 * - It has an end. What goes on for ever, like looking for mail, is a timer that starts flows.
 * - Whoever opens something listens to its errors. One that nobody hears ends the process, and with it what
 *   everybody was doing.
 *
 * Those that must not go at once share a queue: `startFlow(tx, turnFlow, id, { queue: agentId })`. They go
 * one by one, in the order in which they were asked for, also if they are not the same flow. One that
 * sleeps keeps its turn; as soon as it ends or breaks, the next one begins. So none can wait for another of
 * its own queue: they would wait for each other for ever.
 *
 * Only its own code can break a flow, and no other than that one: when it throws, even where nobody waits
 * for it, or when it does not keep these rules. Whatever else goes wrong, from a connection to the whole
 * worker, it stays open and goes on later from where it was.
 *
 * Whoever answers calls `wakeFlow` in the transaction that saves the answer. It carries nothing: it means
 * «look again», so a flow always looks before it waits.
 */
export interface Flow {
  /** With that of its module: `work.task`, `work.task.v2`. It is how one left half way is found again. */
  readonly name: string
  /** If it throws, the flow is left broken and nobody does it again: what somebody has to know, it writes. */
  run(flow: FlowRun, id: string): Promise<void>
}

/**
 * What a flow works with. It belongs to one company and reaches no other.
 *
 * A step that throws has failed for good, also after a restart, and all that the flow gets to know is which
 * one it was: what it needs to know about something that went wrong, the step gives back.
 */
export interface FlowRun {
  readonly orgId: string
  /**
   * A step in the database, under row level security: a `withOrg` that is saved exactly once, also if the
   * process dies in the middle. If it throws, nothing is saved. It only touches the database, because it
   * runs again if the connection is cut. If anything else does not answer, the step has failed.
   */
  withOrg<T>(step: string, change: (tx: OrgTx) => Promise<T>): Promise<AsJson<T>>
  /**
   * A step outside the database: a model, another server. If the process dies in the middle it is done
   * again, and whoever is on the other side has to put up with that. What has to be asked to our database
   * goes better in a step of its own: if its connection is cut in here, all of this is done again.
   * The signal says to leave it there.
   */
  step<T>(step: string, work: (signal: AbortSignal) => Promise<T>): Promise<AsJson<T>>
  /** Sleeps until somebody calls `wakeFlow`, or that many seconds. Says whether somebody did. */
  waitForWake(seconds: number): Promise<boolean>
}

/** What a step gives is kept as JSON, and comes back like that also the first time. */
export type AsJson<T> = T extends string | number | boolean | null | undefined
  ? T
  : T extends Date
    ? string
    : T extends object
      ? { [K in keyof T]: AsJson<T[K]> }
      : T

type Named = Pick<Flow, 'name'>

/**
 * Starts a flow when this transaction is saved, or when its turn comes in a queue of its company. Says
 * whether it is new: the same one starts only once.
 */
export async function startFlow(
  tx: OrgTx,
  { name }: Named,
  id: string,
  { queue }: { queue?: string } = {},
): Promise<boolean> {
  const { rowCount } = await tx.insert(flow).values({ name, id, queue }).onConflictDoNothing()
  return rowCount === 1
}

const isOpen = inArray(flow.state, ['waiting', 'running'])

/** Wakes a flow when this transaction is saved, or when it next sleeps. Says whether it is still open. */
export async function wakeFlow(tx: OrgTx, { name }: Named, id: string): Promise<boolean> {
  const { rowCount } = await tx
    .update(flow)
    .set({ wake: sql`gen_random_uuid()` })
    .where(and(eq(flow.name, name), eq(flow.id, id), isOpen))
  return rowCount === 1
}

/**
 * Those of these that somebody still has to do, or is doing, and in which order they were asked for. For whoever
 * looks after the work that they do: one that is not here has ended, has broken or never was.
 */
export async function readOpenFlows(
  tx: OrgTx,
  { name }: Named,
  ids: readonly string[],
): Promise<Map<string, { place: number }>> {
  const rows = await tx
    .select({ id: flow.id, place: flow.place })
    .from(flow)
    .where(and(eq(flow.name, name), inArray(flow.id, [...ids]), isOpen))
  return new Map(rows.map(({ id, place }) => [id, { place }]))
}
