import { AsyncLocalStorage } from 'node:async_hooks'
import { setTimeout as wait } from 'node:timers/promises'
import { DBOS, DBOSWorkflowConflictError } from '@dbos-inc/dbos-sdk'
import { and, eq, isNull, lt, notExists, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { type Database, insist, isUuid, type OrgTx, type Turn } from '../db/index.ts'
import type { Flow } from '../flows/index.ts'
import { flow } from '../flows/tables.ts'
import { report, SafeError } from '../report.ts'
import { claimFlow, NotOurs, OPEN, type Place } from './claim.ts'
import { looker } from './looker.ts'
import { forEver, type Session, takeSteps, WAKE } from './steps.ts'

/** The flows of a worker, from when it takes its turn until it stops or loses it. */
export interface Flows {
  /** Starts and wakes what a company has asked for. */
  look(orgId: string): void
  /** Looks at everything that is open, in case a notice got lost or DBOS has something else in mind. */
  lookEverywhere(): void
  /** Lets what is being done finish, for as long as it is told, and begins nothing else. */
  stop(graceMs: number): Promise<void>
}

export interface FlowsOptions {
  readonly database: Database
  readonly turn: Turn
  readonly flows: readonly Flow[]
  listCompanies(): Promise<string[]>
}

type Run = (name: string, orgId: string, id: string) => Promise<void>

/** DBOS takes each name once per process, and a worker that loses its turn starts again in the same one. */
const registered = new Map<string, (orgId: string, id: string) => Promise<void>>()
let run: Run = forEver

const idOf = ({ orgId, name, id }: Place) => `${orgId}/${name}/${id}`
const companyOf = (workflowID: string) => workflowID.slice(0, workflowID.indexOf('/'))

/**
 * Has to be called before DBOS starts, which is when it wants to know their names.
 *
 * Our database says which flows are open, what they have done and who has called them. DBOS does them and
 * remembers until when each one sleeps; if it does not agree with ours, it is put right.
 */
export function openFlows({ database, turn, flows, listCompanies }: FlowsOptions): Flows {
  const known = new Map(flows.map((one) => [one.name, one]))
  const twice = flows.find((one) => known.get(one.name) !== one)
  if (twice) throw new SafeError(`Hay dos flujos que se llaman ${twice.name}`)
  for (const { name } of flows) {
    if (registered.has(name)) continue
    const begin = DBOS.registerWorkflow((orgId: string, id: string) => run(name, orgId, id), {
      name,
    })
    registered.set(name, begin)
  }

  const closed = new AbortController()
  const over = AbortSignal.any([turn.lost, closed.signal])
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
  const { during } = session

  /** The ones that this process is doing, each with the mark of the last one to begin. */
  const alive = new Map<string, symbol>()
  /** Until when the ones that it has asked DBOS for may take to begin. */
  const expected = new Map<string, number>()
  /** How many times each one has had to start over without getting to its end. */
  const restarts = new Map<string, number>()
  /** Which names nobody knows, once it has been said. */
  const unknown = new Set<string>()

  // DBOS would write down as failed what throws, and what is not failed has to be taken up again. That is
  // why, when this worker is over, whatever was half way is left hanging instead.
  run = async (name, orgId, id) => {
    const place = { orgId, name, id }
    const workflowID = idOf(place)
    const mark = Symbol()
    alive.set(workflowID, mark)
    expected.delete(workflowID)
    const letGo = () => {
      if (alive.get(workflowID) === mark) alive.delete(workflowID)
    }

    async function leave(error?: unknown) {
      if (over.aborted) return forEver()
      if (error instanceof NotOurs || error instanceof DBOSWorkflowConflictError) {
        letGo()
        // Somebody else is doing it. It may be because this worker has lost its turn without knowing.
        void turn.check()
      } else {
        void outside(startOver, place, letGo, error)
      }
      return forEver()
    }

    // DBOS remembers it from a session that knew more than this one.
    const one = known.get(name)
    if (!one) return forEver()
    try {
      const claim = await during(() => claimFlow(database, place, over))
      // It is over, and DBOS did not get to know.
      if (!claim) return
      let state: 'finished' | 'broken' = 'finished'
      try {
        await takeSteps(one, claim, session, leave)
      } catch (error) {
        if (over.aborted) return forEver()
        report(`Se ha roto el flujo ${name} (${id})`, error)
        state = 'broken'
      }
      await during(() => claim.close(state))
      restarts.delete(workflowID)
    } catch (error) {
      return leave(error)
    }
  }

  /** What is asked from within a flow, DBOS takes for one of its steps. This gets out of there. */
  const outside = AsyncLocalStorage.snapshot()

  /**
   * What DBOS keeps of a flow does not let it go on, or belongs to a future that our database knows nothing
   * about, because it comes from an older copy. It is told to forget it, and it goes on from what we have.
   */
  async function startOver(place: Place, letGo: () => void, error?: unknown) {
    const workflowID = idOf(place)
    const tries = restarts.get(workflowID) ?? 0
    restarts.set(workflowID, tries + 1)
    const what = `DBOS no puede seguir con el flujo ${place.name} (${place.id}) y se le pide otra vez`
    if (error === undefined) console.warn(`${what}: va por delante de nuestra base de datos`)
    else report(what, error)
    if (tries > 0) {
      const ms = Math.min(1000 * 2 ** (tries - 1), 300_000)
      await wait(ms, undefined, { signal: over, ref: false }).catch(() => {})
    }
    letGo()
    try {
      await during(() => DBOS.deleteWorkflows([workflowID]))
    } catch (problem) {
      report(what, problem)
    }
    lookerOf(place.orgId)(true)
  }

  /**
   * Compares what a company has open, or only what has been asked for, with what DBOS thinks, and changes
   * DBOS. It writes nothing in ours: whoever has one of its flows in their hands makes nobody wait here.
   */
  async function lookAt(orgId: string, atEverything: boolean) {
    // First DBOS: what begins between one and the other would look as if it were over.
    let theirs = atEverything ? await during(() => listInDbos({ of: orgId })) : []
    const isCalled = sql<boolean>`${flow.wake} IS DISTINCT FROM ${flow.heard}`
    const isAsked = or(eq(flow.state, 'waiting'), isCalled)
    const rows = await during(() =>
      insist(
        () =>
          database.withOrg(orgId, (tx) =>
            tx
              .select({ name: flow.name, id: flow.id, wake: flow.wake, isCalled })
              .from(flow)
              .where(and(OPEN, isItsTurn(tx), atEverything ? undefined : isAsked)),
          ),
        over,
      ),
    )
    const open = new Map(rows.map((row) => [idOf({ orgId, ...row }), row]))
    if (!atEverything && open.size > 0) {
      theirs = await during(() => listInDbos({ ids: [...open.keys()] }))
    }
    const inDbos = new Map(theirs.map((one) => [one.workflowID, one]))

    const problems: unknown[] = []
    async function tryTo(work: () => Promise<unknown>) {
      try {
        await during(work)
        return true
      } catch (error) {
        problems.push(error)
        return false
      }
    }

    // What DBOS believes to be over, and what is over and nobody is doing. It writes down when each thing
    // happened, and from there comes how long somebody took to answer.
    const useless = theirs
      .filter(
        ({ workflowID, status }) =>
          !GOES_ON.has(status) || (!open.has(workflowID) && !alive.has(workflowID)),
      )
      .map(({ workflowID }) => workflowID)
    if (useless.length > 0 && (await tryTo(() => DBOS.deleteWorkflows(useless)))) {
      for (const workflowID of useless) {
        inDbos.delete(workflowID)
        alive.delete(workflowID)
      }
    }

    for (const { name } of open.values()) {
      if (known.has(name) || unknown.has(name)) continue
      unknown.add(name)
      console.error(`Nadie sabe hacer el flujo ${name}. Se queda esperando.`)
    }
    const ours = [...open].filter(([, { name }]) => known.has(name))

    // There is only one worker: what DBOS thinks that another one is doing, nobody is.
    const left = ours
      .map(([workflowID]) => workflowID)
      .filter((workflowID) => {
        const { status, executorId } = inDbos.get(workflowID) ?? {}
        if (status !== 'PENDING') return false
        const isExpected = (expected.get(workflowID) ?? 0) > Date.now()
        return executorId !== DBOS.executorID || (!alive.has(workflowID) && !isExpected)
      })
    if (left.length > 0) {
      // Unless there are two, because this one has lost its turn and does not know yet.
      await during(() => turn.check())
      await begin(left, () => DBOS.resumeWorkflows(left))
    }

    for (const [workflowID, { name, id, wake, isCalled }] of ours) {
      const start = registered.get(name)
      if (start && !inDbos.has(workflowID)) {
        await begin([workflowID], () => DBOS.startWorkflow(start, { workflowID })(orgId, id))
      }
      // It is told until it says that it has heard; with its number, twice is the same as once.
      if (wake && isCalled) await tryTo(() => DBOS.send(workflowID, true, WAKE, wake))
    }
    if (problems.length > 0) throw problems[0]

    async function begin(workflowIDs: string[], work: () => Promise<unknown>) {
      for (const workflowID of workflowIDs) expected.set(workflowID, Date.now() + 60_000)
      if (await tryTo(work)) return
      for (const workflowID of workflowIDs) expected.delete(workflowID)
    }
  }

  /** One for each company, so that none waits for another. */
  const lookers = new Map<string, ReturnType<typeof looker>>()
  function lookerOf(orgId: string) {
    const look = lookers.get(orgId) ?? looker((all) => lookAt(orgId, all), over)
    lookers.set(orgId, look)
    return look
  }

  const lookEverywhere = looker(async () => {
    await during(() => turn.check())
    const companies = await during(() => insist(listCompanies, over))
    // Also the ones that only DBOS knows, when our database comes from an older copy.
    const theirs = await during(() => listInDbos({}))
    const others = theirs.map(({ workflowID }) => companyOf(workflowID)).filter(isUuid)
    for (const orgId of new Set([...companies, ...others])) lookerOf(orgId)(true)
  }, over)

  return {
    look: (orgId) => lookerOf(orgId)(),
    lookEverywhere: () => lookEverywhere(),

    async stop(graceMs) {
      isStopping = true
      await Promise.race([Promise.allSettled(doing), wait(graceMs, undefined, { ref: false })])
      closed.abort()
    },
  }
}

/** Of each queue, the one that has begun or, if there is none, the first. */
function isItsTurn(tx: OrgTx) {
  const other = alias(flow, 'other')
  const cameFirst = and(eq(other.state, 'waiting'), lt(other.place, flow.place))
  const before = tx
    .select({ id: other.id })
    .from(other)
    .where(and(eq(other.queue, flow.queue), or(eq(other.state, 'running'), cameFirst)))
  return or(isNull(flow.queue), eq(flow.state, 'running'), notExists(before))
}

const GOES_ON = new Set(['PENDING', 'ENQUEUED', 'DELAYED', 'SUSPENDED'])

const listInDbos = ({ of, ids }: { of?: string; ids?: string[] }) =>
  DBOS.listWorkflows({
    ...(of ? { workflow_id_prefix: `${of}/` } : {}),
    ...(ids ? { workflowIDs: ids } : {}),
    loadInput: false,
    loadOutput: false,
  })
