import { DBOS } from '@dbos-inc/dbos-sdk'
import { and, eq, sql } from 'drizzle-orm'
import { type Database, insist, type OrgTx } from '../db/index.ts'
import type { AsJson, FlowRun } from '../flows/index.ts'
import { flowStep } from '../flows/tables.ts'

export const WAKE = 'wake'
const NOBODY = 'nobody'

/** From when a worker takes its turn until it stops or loses it. */
export interface Session {
  /** Whatever was half way when this is aborted is as if it had never been begun: the next one does it. */
  readonly over: AbortSignal
  /** For what has to finish before stopping. Once it is stopping, it does not even begin. */
  during<T>(work: () => Promise<T>): Promise<T>
}

/** What went wrong may carry data of the company, and DBOS keeps this one. */
class StepFailed extends Error {
  constructor(step: string) {
    super(`Falla el paso «${step}»`)
  }
}

/**
 * The steps of a flow. DBOS remembers which ones are done, and gets nothing else: what they gave stays in
 * our database, where each company sees its own, and is saved together with what they change.
 */
export function stepsOf(
  database: Database,
  { over, during }: Session,
  { orgId, name, id }: { orgId: string; name: string; id: string },
): FlowRun {
  let count = 0
  const inOrg = <T>(work: (tx: OrgTx) => Promise<T>) =>
    insist(() => database.withOrg(orgId, work), over)

  /** Cut is not the same as failed, and nobody must write down that it was: it is left hanging. */
  async function unlessCut<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work()
    } catch (error) {
      if (over.aborted) return forEver()
      throw error
    }
  }

  async function find(tx: OrgTx, number: number, step: string) {
    const [done] = await tx
      // As text, because Drizzle reads again as JSON a text that already came from there.
      .select({
        name: flowStep.name,
        failed: flowStep.failed,
        result: sql<string | null>`${flowStep.result}::text`,
      })
      .from(flowStep)
      .where(isStep(number))
    if (!done) return null
    if (done.name !== step) {
      throw new Error(`Ha cambiado de pasos: el ${number} era «${done.name}» y ahora es «${step}»`)
    }
    if (done.failed) throw new StepFailed(step)
    return { result: done.result === null ? undefined : JSON.parse(done.result) }
  }

  async function read(tx: OrgTx, number: number, step: string) {
    const done = await find(tx, number, step)
    if (!done) throw new Error(`Falta lo que dio el paso «${step}»`)
    return done.result
  }

  /** Says whether it is the first one. If another one is writing it right now, it waits to know. */
  async function write(tx: OrgTx, number: number, step: string, result?: unknown, failed = false) {
    const { rowCount } = await tx
      .insert(flowStep)
      .values({ flow: name, flowId: id, number, name: step, failed, result: asColumn(result) })
      .onConflictDoNothing()
    return rowCount === 1
  }

  /** What it gives counts, unless another one got there first. */
  const keep = (number: number, step: string, result: unknown) =>
    inOrg(async (tx) => ((await write(tx, number, step, result)) ? result : read(tx, number, step)))

  async function once<T>(step: string, work: (number: number) => Promise<T>): Promise<T> {
    const number = ++count
    let now: { result: T } | undefined
    const attempt = () =>
      unlessCut(async () => {
        try {
          now = { result: await work(number) }
        } catch (error) {
          if (over.aborted || error instanceof StepFailed) throw error
          console.error(`Falla el paso «${step}» del flujo ${name} (${id}):`, error)
          await inOrg((tx) => write(tx, number, step, undefined, true))
          throw new StepFailed(step)
        }
      })
    await during(() => DBOS.runStep(attempt, { name: step }))
    return now ? now.result : inOrg((tx) => read(tx, number, step))
  }

  const isStep = (number: number) =>
    and(eq(flowStep.flow, name), eq(flowStep.flowId, id), eq(flowStep.number, number))

  return {
    orgId,

    withOrg: (step, change) =>
      once(step, (number) =>
        inOrg(async (tx) => {
          // Before doing it: a worker that has lost its turn may still be saving this same step.
          if (!(await write(tx, number, step))) return read(tx, number, step)
          const result = asJson(await change(tx))
          await tx
            .update(flowStep)
            .set({ result: asColumn(result) })
            .where(isStep(number))
          return result
        }),
      ),

    step: (step, work) =>
      once(step, async (number) => {
        const done = await inOrg((tx) => find(tx, number, step))
        if (done) return done.result
        return keep(number, step, asJson(await withItsSignal(over, work)))
      }),

    async waitForWake(seconds) {
      const number = ++count
      const step = 'waitForWake'
      const done = await during(() => inOrg((tx) => find(tx, number, step)))
      // One that is over neither waits again nor takes what came for the next one, also if DBOS has lost
      // its memory. This is not `during` anything: it may last for days, and nobody stops for it.
      const woken = (await DBOS.recv(done ? NOBODY : WAKE, done ? 0 : seconds)) !== null
      return done ? done.result : during(() => keep(number, step, woken))
    },
  }
}

/** A signal for each step: whoever gets it may forget to let go of it, and `over` lasts for days. */
async function withItsSignal<T>(over: AbortSignal, work: (signal: AbortSignal) => Promise<T>) {
  over.throwIfAborted()
  const own = new AbortController()
  const abort = () => own.abort(over.reason)
  over.addEventListener('abort', abort)
  try {
    return await work(own.signal)
  } finally {
    over.removeEventListener('abort', abort)
  }
}

const asJson = <T>(result: T): AsJson<T> =>
  result === undefined ? (result as AsJson<T>) : JSON.parse(JSON.stringify(result))
const asColumn = (result: unknown) =>
  result === undefined ? null : sql`${JSON.stringify(result)}::json`

/** For what must neither go on nor fail. Nobody keeps it, so it takes up no room either. */
export const forEver = () => new Promise<never>(() => {})
