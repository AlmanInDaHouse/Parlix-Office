import { setTimeout as wait } from 'node:timers/promises'
import { DBOS } from '@dbos-inc/dbos-sdk'
import { and, eq, inArray, notExists, or, sql } from 'drizzle-orm'
import { type Database, insist, isOutage, type OrgTx } from '../db/index.ts'
import type { Flow } from '../flows/index.ts'
import { flow, flowStep } from '../flows/tables.ts'
import { forEver, type Session, stepsOf, WAKE } from './steps.ts'

/** The flows of a worker, from when it takes its turn until it stops or loses it. */
export interface Flows {
  /** Takes up what another worker left half way, and forgets what is over. */
  tidy(): Promise<void>
  /** Starts and wakes what a company has asked for or, the first time, everything it has open. */
  handOver(orgId: string, everything: boolean): Promise<void>
  /** Lets what is being done finish, for as long as it is told, and begins nothing else. */
  stop(graceMs: number): Promise<void>
}

type Run = (name: string, orgId: string, id: string) => Promise<void>

/** DBOS takes each name once per process, and a worker that loses its turn starts again in the same one. */
const registered = new Map<string, (orgId: string, id: string) => Promise<void>>()
let run: Run = forEver

function register(name: string) {
  if (registered.has(name)) return
  const begin = DBOS.registerWorkflow((orgId: string, id: string) => run(name, orgId, id), {
    name,
    // Each restart counts as an attempt, and a flow that waits for somebody may see a lot of them.
    maxRecoveryAttempts: 1_000_000,
  })
  registered.set(name, begin)
}

/** Has to be called before DBOS starts, which is when it wants to know their names. */
export function openFlows(database: Database, flows: readonly Flow[], lost: AbortSignal): Flows {
  const known = new Map(flows.map((one) => [one.name, one]))
  const twice = flows.find((one) => known.get(one.name) !== one)
  if (twice) throw new Error(`Hay dos flujos que se llaman ${twice.name}`)
  const closed = new AbortController()
  const over = AbortSignal.any([lost, closed.signal])
  const doing = new Set<Promise<unknown>>()
  let isStopping = false

  const session: Session = {
    over,
    async during(work) {
      if (isStopping || over.aborted) return forEver()
      const current = work()
      doing.add(current)
      try {
        return await current
      } catch (error) {
        if (over.aborted) return forEver()
        throw error
      } finally {
        doing.delete(current)
      }
    },
  }

  const isIt = (name: string, id: string) => and(eq(flow.name, name), eq(flow.id, id))
  const theOpen = (tx: OrgTx, name: string, id: string) =>
    tx
      .select({ id: flow.id })
      .from(flow)
      .where(and(isIt(name, id), OPEN))
  const isOpen = (orgId: string, name: string, id: string) =>
    session.during(() =>
      insist(
        () => database.withOrg(orgId, async (tx) => (await theOpen(tx, name, id)).length > 0),
        over,
      ),
    )
  const close = (orgId: string, name: string, id: string, state: 'finished' | 'broken') =>
    session.during(() =>
      insist(
        () => database.withOrg(orgId, (tx) => tx.update(flow).set({ state }).where(isIt(name, id))),
        over,
      ),
    )

  for (const { name } of flows) register(name)
  // DBOS would write down as failed what throws, and what is not failed has to be taken up again. That is
  // why, when this worker is over, whatever was half way is left hanging instead.
  run = async (name, orgId, id) => {
    const one = known.get(name)
    // DBOS remembers it from a session that knew more than this one.
    if (!one) return forEver()
    try {
      // It may be over without DBOS knowing, and its steps, forgotten.
      if (!(await isOpen(orgId, name, id))) return
      await one.run(stepsOf(database, session, { orgId, name, id }), id)
      await close(orgId, name, id, 'finished')
    } catch (error) {
      if (over.aborted) return forEver()
      console.error(`Se ha roto el flujo ${name} (${id}):`, error)
      await close(orgId, name, id, 'broken')
    }
  }

  async function handOverOne(orgId: string, { name, id, state, wakes, wakesGiven }: Row) {
    const begin = known.has(name) && registered.get(name)
    if (!begin) throw new Error('Ningún módulo sabe hacerlo')
    const workflowID = `${orgId}/${name}/${id}`
    // If DBOS does not have it, it is because it is new or because its database has been lost.
    const isThere = (await DBOS.getWorkflowStatus(workflowID)) !== null
    if (!isThere) await DBOS.startWorkflow(begin, { workflowID })(orgId, id)
    // With its number, giving it twice is giving it once: this may die before the next line.
    if (wakes > (isThere ? wakesGiven : 0)) {
      await DBOS.send(workflowID, true, WAKE, String(wakes))
    }
    if (state === 'running' && wakes === wakesGiven) return
    await database.withOrg(orgId, (tx) =>
      tx
        .update(flow)
        .set({ state: 'running', wakesGiven: wakes })
        // By now it may even be over.
        .where(and(isIt(name, id), OPEN)),
    )
  }

  return {
    async tidy() {
      // Only one works at a time: what DBOS thinks that another one is doing, nobody is.
      const pending = await DBOS.listWorkflows({
        status: 'PENDING',
        loadInput: false,
        loadOutput: false,
      })
      const others = new Set(pending.map(({ executorId = '' }) => executorId))
      others.delete(DBOS.executorID)
      if (others.size) await DBOS.recoverWorkflows([...others])

      // DBOS writes down when each thing happened, and from there comes how long somebody took to answer.
      const done = await DBOS.listWorkflows({ status: 'SUCCESS', loadOutput: false, limit: 1000 })
      for (const { workflowName, input } of done) {
        const [orgId, id] = input as [string, string]
        const itsSteps = and(eq(flowStep.flow, workflowName), eq(flowStep.flowId, id))
        await database.withOrg(orgId, (tx) =>
          // If ours says that it goes on, it does, and from where it was.
          tx.delete(flowStep).where(and(itsSteps, notExists(theOpen(tx, workflowName, id)))),
        )
      }
      if (done.length) await DBOS.deleteWorkflows(done.map(({ workflowID }) => workflowID))
    },

    async handOver(orgId, everything) {
      const asked = or(eq(flow.state, 'waiting'), sql`${flow.wakes} > ${flow.wakesGiven}`)
      const rows = await database.withOrg(orgId, (tx) =>
        tx
          .select()
          .from(flow)
          .where(and(OPEN, everything ? undefined : asked)),
      )
      for (const row of rows) {
        try {
          await handOverOne(orgId, row)
        } catch (error) {
          if (isOutage(error)) throw error
          console.error(`No se puede empezar el flujo ${row.name} (${row.id}):`, error)
        }
      }
    },

    async stop(graceMs) {
      isStopping = true
      await Promise.race([Promise.allSettled(doing), wait(graceMs, undefined, { ref: false })])
      closed.abort()
    },
  }
}

type Row = typeof flow.$inferSelect
const OPEN = inArray(flow.state, ['waiting', 'running'])
