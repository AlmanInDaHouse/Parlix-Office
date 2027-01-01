import { and, asc, eq, isNotNull, isNull, or, sql } from 'drizzle-orm'
import type { Database, OrgTx } from '../../db/index.ts'
import { readOpenFlows } from '../../flows/index.ts'
import { report } from '../../report.ts'
import { findOrchestrator, readHeartbeats } from '../agents/index.ts'
import { actionsOf, ofTask } from '../approvals/index.ts'
import { TURN_FLOW } from './flows.ts'
import { mailIn } from './mails.ts'
import { nextMove } from './next.ts'
import { daughtersOf } from './open.ts'
import { isPending } from './questions.ts'
import { show } from './show.ts'
import { addStep, changeStep, holdTask, isVisit, partyOf, stepsOf } from './steps.ts'
import { question, type StepRow, task, taskStep } from './tables.ts'

// Whoever looks after the work that is under way. It does none of it, nor starts it again: it tells people how it
// goes. Slow is past its time with somebody at it. Stuck is that nobody is, and whoever can has to have a look.

/** Four signs of life and a bit more. */
const SILENCE_MS = 45_000
/** The worker takes up what is asked for at once, and looks everywhere every minute in case a call got lost. */
const UNTOUCHED_MS = 75_000
const LOOK_EVERY_MS = 30_000
/** Nobody has been looking for this long: the computer was asleep, and so were all those who work in it. */
const ASLEEP_MS = 120_000

export interface WatcherDependencies {
  database: Pick<Database, 'withOrg'>
  listCompanies(): Promise<string[]>
  now?: () => Date
}

export interface Watcher {
  look(): Promise<void>
}

/** Something that is not as it should. */
interface Trouble {
  /** What it is about, and what is wrong with it. */
  key: string
  /** How it is. As soon as this changes, somebody is at it. */
  mark: string
  /** For how long it has to be exactly like this before anybody is told. */
  patienceMs: number
  what: 'late' | 'broken' | 'silent' | 'untouched' | 'standstill'
  taskId: string
  stepId: string | null
}

/**
 * It runs in every process, so that somebody notices when the one that has died is the one that works. How long
 * something has been like that it counts by itself, since it first saw it, and only while it has been looking:
 * neither a process that has just started nor a computer that wakes up make anybody look dead.
 */
export function openWatcher({
  database,
  listCompanies,
  now = () => new Date(),
}: WatcherDependencies): Watcher {
  const companies = new Map<
    string,
    { at: number; seen: Map<string, { mark: string; since: number }> }
  >()

  async function lookAt(orgId: string) {
    const at = now()
    const troubles = await database.withOrg(orgId, (tx) => findTroubles(tx, at), {
      readOnly: true,
      isolationLevel: 'repeatable read',
    })
    const last = companies.get(orgId)
    const before = last && at.getTime() - last.at < ASLEEP_MS ? last.seen : null
    // Whatever is not there any more is forgotten.
    const seen = new Map(
      troubles.map(({ key, mark }) => {
        const known = before?.get(key)
        return [key, known?.mark === mark ? known : { mark, since: at.getTime() }]
      }),
    )
    companies.set(orgId, { at: at.getTime(), seen })
    for (const trouble of troubles) {
      const since = seen.get(trouble.key)?.since ?? at.getTime()
      if (at.getTime() - since < trouble.patienceMs) continue
      // One that cannot be told does not leave the rest without telling.
      await database
        .withOrg(orgId, (tx) => tell(tx, trouble, at))
        .catch((error) => report(`No se ha podido avisar de la tarea ${trouble.taskId}`, error))
    }
  }

  return {
    async look() {
      for (const orgId of await listCompanies()) {
        // What goes wrong in one is not the fault of the rest.
        await lookAt(orgId).catch((error) => report(`No se ha podido mirar ${orgId}`, error))
      }
    },
  }
}

/** From time to time, until it is told to stop. If it fails once, the next one sees it all. */
export function watchOnTime(dependencies: WatcherDependencies, everyMs = LOOK_EVERY_MS) {
  const watcher = openWatcher(dependencies)
  let looking: Promise<void> | null = null
  const look = () => {
    looking ??= watcher
      .look()
      .catch((error) => report('No se ha podido mirar cómo va el trabajo', error))
      .finally(() => {
        looking = null
      })
  }
  look()
  const timer = setInterval(look, everyMs)
  return async () => {
    clearInterval(timer)
    await looking
  }
}

/** Everything that is not as it should in a company, or only in one task. */
async function findTroubles(tx: OrgTx, at: Date, taskId?: string): Promise<Trouble[]> {
  const isIt = taskId === undefined ? undefined : eq(task.id, taskId)
  const agents = await readHeartbeats(tx)
  const isHalted = (agentId: string | null) => agents.get(agentId ?? '')?.halted === true

  const turns = await tx
    .select({ step: taskStep })
    .from(taskStep)
    .innerJoin(task, eq(task.id, taskStep.taskId))
    .where(
      and(isIt, isNull(task.closedAt), isNull(taskStep.finishedAt), isNotNull(taskStep.turnId)),
    )
  const flows = await readOpenFlows(
    tx,
    TURN_FLOW,
    turns.flatMap(({ step }) => step.turnId ?? []),
  )
  const placeOf = ({ turnId }: StepRow) =>
    flows.get(turnId ?? '')?.place ?? Number.POSITIVE_INFINITY
  /** The rest of the queue of an agent waits for the first one, and it is enough to say it of that one. */
  const isFirst = (step: StepRow) =>
    !turns.some(
      ({ step: other }) => other.agentId === step.agentId && placeOf(other) < placeOf(step),
    )
  const ofTurns = turns.flatMap(({ step }): Trouble[] => {
    const { id: stepId, turnId, agentId, status, stopped, late, deadlineAt } = step
    // Whoever stopped it knows, and it goes on when they say.
    if (isHalted(agentId)) return []
    const of = { taskId: step.taskId, stepId }
    if (!flows.has(turnId ?? '')) {
      const key = `${stepId} broken`
      return [{ ...of, what: 'broken', key, mark: `${turnId}`, patienceMs: 0 }]
    }
    if (stopped) return []
    const mark = `${turnId} ${agents.get(agentId ?? '')?.at?.toISOString()}`
    if (status !== 'started') {
      const key = `${stepId} untouched`
      return isFirst(step)
        ? [{ ...of, what: 'untouched', key, mark, patienceMs: UNTOUCHED_MS }]
        : []
    }
    const isPast = !late && deadlineAt !== null && deadlineAt <= at
    return [
      { ...of, what: 'silent', key: `${stepId} silent`, mark, patienceMs: SILENCE_MS },
      ...(isPast
        ? [
            {
              ...of,
              what: 'late',
              key: `${stepId} late`,
              mark: `${turnId}`,
              patienceMs: 0,
            } as const,
          ]
        : []),
    ]
  })
  // To hand something out is up to the orchestrator.
  if (isHalted(await findOrchestrator(tx))) return ofTurns
  return [...ofTurns, ...(await findStandstills(tx, isIt))]
}

/** The tasks that have something to be done that nobody has, nor has it been said. */
async function findStandstills(
  tx: OrgTx,
  isIt: ReturnType<typeof eq> | undefined,
): Promise<Trouble[]> {
  const rows = await tx
    .select()
    .from(task)
    .where(
      and(
        isIt,
        isNull(task.closedAt),
        sql`NOT EXISTS (
          SELECT FROM ${taskStep}
          WHERE ${taskStep.taskId} = ${task.id} AND ${taskStep.finishedAt} IS NULL
            AND ${or(isNotNull(taskStep.turnId), isNotNull(taskStep.stopped))}
        )`,
        sql`NOT EXISTS (
          SELECT FROM ${question}
          WHERE ${question.taskId} = ${task.id} AND ${isPending}
        )`,
      ),
    )
    .orderBy(asc(task.id))
  const troubles: Trouble[] = []
  for (const row of rows) {
    const { id: taskId, updatedAt } = row
    const steps = await stepsOf(tx, taskId)
    const daughters = await daughtersOf(tx, taskId)
    // Whether the next one is still here changes what has to be done, and not that something has to.
    const actions = await actionsOf(tx, ofTask(taskId))
    const mail = await mailIn(tx, row)
    const move = nextMove({ steps, isAsking: false, daughters, actions, mail, isHere: () => true })
    if (move.do === 'wait') continue
    troubles.push({
      what: 'standstill',
      key: `${taskId} standstill`,
      mark: `${updatedAt.toISOString()} ${move.do}`,
      patienceMs: UNTOUCHED_MS,
      taskId,
      stepId: null,
    })
  }
  return troubles
}

const NOBODY_THERE = 'Puede que esté parado el servidor que hace el trabajo. Si vuelve, sigue solo.'
const WHY = {
  broken:
    'Ha fallado algo dentro de Parlix y se ha quedado a medias. Lo que ya estaba hecho no se ha perdido.',
  silent: `No da señales de vida. ${NOBODY_THERE}`,
  untouched: `Nadie ha empezado con esto. ${NOBODY_THERE}`,
  standstill:
    'Nadie sigue con la tarea. Puede que haya fallado algo dentro de Parlix, o que esté parado el servidor que hace el trabajo. Lo que ya estaba hecho no se ha perdido.',
}

/** Leaves it said, for everybody and once, however many are looking. */
async function tell(tx: OrgTx, trouble: Trouble, at: Date): Promise<void> {
  const { what, taskId, stepId } = trouble
  const held = await holdTask(tx, eq(task.id, taskId))
  if (!held) return
  // Looked at again with the task in our hands: somebody may have come in the meantime, or the watcher of
  // another process may have told it already.
  const isSame = ({ key, mark }: Trouble) => key === trouble.key && mark === trouble.mark
  if (!(await findTroubles(tx, at, taskId)).some(isSame)) return

  if (what !== 'late') {
    // Nobody is going to take the orchestrator back to its desk either.
    for (const visit of held.steps.filter(isVisit)) {
      await changeStep(tx, held, visit, { status: 'done', finishedAt: at })
    }
  }
  if (what === 'standstill') {
    await addStep(tx, held, {
      kind: 'assign',
      status: 'waiting',
      stopped: 'stuck',
      title: 'Seguir con la tarea',
      summary: WHY.standstill,
      party: partyOf(held.orchestrator),
      agentId: held.orchestrator.id,
    })
  } else {
    const step = held.steps.find(({ id }) => id === stepId)
    if (!step) return
    // If its flow is still there, it keeps it: when somebody takes it up, it goes on by itself.
    await changeStep(
      tx,
      held,
      step,
      what === 'late'
        ? { late: true }
        : {
            status: 'waiting',
            stopped: 'stuck',
            summary: WHY[what],
            ...(what === 'broken' && { turnId: null }),
          },
    )
  }
  await show(tx, held)
}
