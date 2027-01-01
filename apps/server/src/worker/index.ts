import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { DBOS } from '@dbos-inc/dbos-sdk'
import type { Config } from '../config.ts'
import {
  askPostgres,
  type Database,
  flowsUrl,
  isOutage,
  type Outside,
  openFlowsPool,
  type Turn,
  takeTurn,
} from '../db/index.ts'
import type { Flow } from '../flows/index.ts'
import type { Hold, Leaving } from '../outbox/index.ts'
import type { MailPort } from '../ports/mail.ts'
import { complainer, describe, report } from '../report.ts'
import { openFlows } from './flows.ts'
import { openOutgoing } from './outgoing.ts'
import { openRounds, type Round } from './rounds.ts'
import { openSession } from './session.ts'
import { breakItsFlow } from './steps.ts'

export { closeItsFlow } from './steps.ts'

export interface WorkerOptions {
  config: Config['database']
  /** Only for the worker, like `outside`: it cuts their connections when it loses its turn. */
  database: Database
  outside: Outside
  flows: readonly Flow[]
  mail: MailPort
  /** What is not to leave yet. Without it, everything leaves. */
  hold?: Hold
  /** Looks at what leaves, and writes down that it has. */
  leaving?: Leaving
  /** What has to be looked at every so often while this process has the turn. */
  rounds?: readonly Round[]
  /** How often it looks everywhere, in case a notice got lost, and tidies up. */
  lookEveryMs?: number
  /** How often it asks for its turn while another process has it. */
  askEveryMs?: number
  /** How often it makes sure that it still has its turn. */
  checkEveryMs?: number
  /** How long it lets what it is doing finish when it is told to stop. */
  graceMs?: number
}

export interface Worker {
  close(): Promise<void>
}

/**
 * Runs the durable flows and sends what leaves, one process at a time: two would take what the other one is
 * doing for something that was left half way. The rest wait, and their turn comes when that one stops or dies.
 *
 * It resolves when it is working or waiting for its turn. What fails until then is for whoever starts it;
 * after that, it starts again by itself.
 */
export async function startWorker(options: WorkerOptions): Promise<Worker> {
  const { config, askEveryMs = 2000, checkEveryMs } = options
  const stopping = new AbortController()

  /** Null while another process has the turn. */
  async function begin() {
    const turn = await takeTurn(config, { checkEveryMs })
    if (!turn) return null
    try {
      return { over: AbortSignal.any([turn.lost, stopping.signal]), end: await work(options, turn) }
    } catch (error) {
      await turn.release()
      throw error
    }
  }

  process.on('unhandledRejection', breakItsFlow)
  const letGo = () => process.off('unhandledRejection', breakItsFlow)
  let working = await begin().catch((error) => {
    letGo()
    throw error
  })
  if (!working) console.info('Worker: ya hay otro proceso trabajando. Este espera su turno.')

  async function live() {
    let failures = 0
    const what = 'El worker sigue sin poder trabajar, y lo vuelve a intentar'
    let complain = complainer(what)
    for (;;) {
      try {
        if (working) {
          const { over, end } = working
          if (!over.aborted) await once(over, 'abort')
          working = null
          await end()
          if (!stopping.signal.aborted)
            console.warn('El worker ha perdido su turno. Lo pide otra vez.')
        } else {
          const ms = Math.min(askEveryMs * 2 ** failures, 300_000)
          await wait(ms, undefined, { signal: stopping.signal }).catch(() => {})
        }
        if (stopping.signal.aborted) return
        working = await begin()
        failures = 0
        complain = complainer(what)
      } catch (error) {
        if (isOutage(error)) {
          complain(error)
          continue
        }
        failures++
        report('El worker no puede seguir, y lo vuelve a intentar', error)
      }
    }
  }
  const life = live()

  return {
    async close() {
      stopping.abort()
      await life
      letGo()
      console.info('Worker parado.')
    },
  }
}

/** Starts DBOS and what gives it work. Returns how to end both, and the turn with them. */
async function work(options: WorkerOptions, turn: Turn) {
  const { config, database, outside, lookEveryMs = 60_000, graceMs = 10_000 } = options
  const session = openSession(turn)
  const { listCompanies } = outside
  const flows = openFlows({ database, session, listCompanies, flows: options.flows })
  const outgoing = openOutgoing({ ...options, session })
  const lookEverywhere = () => {
    flows.lookEverywhere()
    outgoing.lookEverywhere()
  }
  const ofDbos = openFlowsPool(config)
  let isStopping = false
  // Whoever has it now goes on from here. And if it was lost because nobody answers there, it may be the
  // same in the rest of its connections: whoever were waiting for an answer would never let go.
  turn.lost.addEventListener('abort', () => {
    isStopping = true
    ofDbos.cut()
    database.cut()
    outside.cut()
  })
  const inWords = (said: unknown) => (typeof said === 'string' ? said : describe(said))
  DBOS.setConfig({
    name: 'parlix-office',
    systemDatabaseUrl: flowsUrl(config),
    systemDatabasePool: ofDbos.pool,
    // Each time a new one, so that DBOS does not take up by itself what another one left: after a hundred
    // times it gives up on a flow, and one that sleeps for months sees more restarts than that.
    executorID: `worker-${randomUUID()}`,
    // Always the same one: DBOS only goes on with what was started with its own.
    applicationVersion: '1',
    logger: {
      debug() {},
      info() {},
      // While stopping, it warns about the flows that are left asleep. That is what they have to do.
      warn: (said) => void (isStopping || console.warn(inWords(said))),
      error: (said) => console.error(inWords(said)),
    },
  })
  try {
    await askPostgres(() => DBOS.launch())
    const stopListening = await database.listen('work', {
      onNotice: (notice) =>
        notice.table === 'flow' ? flows.look(notice.orgId) : outgoing.look(notice.orgId),
      onReconnect: lookEverywhere,
    })
    lookEverywhere()
    openRounds(options.rounds ?? [], session)
    const timer = setInterval(lookEverywhere, lookEveryMs)
    console.info('Worker en marcha.')
    return async () => {
      isStopping = true
      clearInterval(timer)
      try {
        await session.stop(turn.lost.aborted ? 0 : graceMs)
        await askPostgres(() => DBOS.shutdown())
      } finally {
        await ofDbos.pool.end()
        await stopListening()
        await turn.release()
      }
    }
  } catch (error) {
    // DBOS may already be going on with what another worker left.
    await session.stop(0)
    await DBOS.shutdown()
    await ofDbos.pool.end()
    throw error
  }
}
