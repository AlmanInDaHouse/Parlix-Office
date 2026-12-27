import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { DBOS } from '@dbos-inc/dbos-sdk'
import type { Config } from '../config.ts'
import { type Database, flowsUrl, insist, isOutage, type Turn, takeTurn } from '../db/index.ts'
import type { Flow } from '../flows/index.ts'
import { type Flows, openFlows } from './flows.ts'

export interface WorkerOptions {
  config: Config['database']
  database: Database
  listCompanies(): Promise<string[]>
  flows: readonly Flow[]
  /** How often it looks everywhere, in case a notice got lost, and tidies up. */
  lookEveryMs?: number
  /** How often it asks for its turn while another process has it. */
  askEveryMs?: number
  /** How long it lets what it is doing finish when it is told to stop. */
  graceMs?: number
}

export interface Worker {
  close(): Promise<void>
}

/**
 * Runs the durable flows, one process at a time: two would take what the other one is doing for something
 * that was left half way. The rest wait, and their turn comes when that one stops or dies.
 *
 * It resolves when it is working or waiting for its turn. What fails until then is for whoever starts it;
 * after that, it starts again by itself.
 */
export async function startWorker(options: WorkerOptions): Promise<Worker> {
  const { config, askEveryMs = 2000 } = options
  const stopping = new AbortController()

  /** Null while another process has the turn. */
  async function begin() {
    const turn = await takeTurn(config)
    if (!turn) return null
    try {
      return { over: AbortSignal.any([turn.lost, stopping.signal]), end: await work(options, turn) }
    } catch (error) {
      await turn.release()
      throw error
    }
  }

  let working = await begin()
  if (!working) console.info('Worker: ya hay otro proceso trabajando. Este espera su turno.')

  async function live() {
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
          await wait(askEveryMs, undefined, { signal: stopping.signal }).catch(() => {})
        }
        if (stopping.signal.aborted) return
        working = await begin()
      } catch (error) {
        if (!isOutage(error))
          console.error('El worker no puede seguir, y lo vuelve a intentar:', error)
      }
    }
  }
  const life = live()

  return {
    async close() {
      stopping.abort()
      await life
    },
  }
}

/** Starts DBOS and what gives it work. Returns how to end both, and the turn with them. */
async function work(options: WorkerOptions, turn: Turn) {
  const flows = openFlows(options.database, options.flows, turn.lost)
  let isStopping = false
  DBOS.setConfig({
    name: 'parlix-office',
    systemDatabaseUrl: flowsUrl(options.config),
    systemDatabasePoolSize: 5,
    // Each time a new one: whatever is in the name of any other was left half way.
    executorID: `worker-${randomUUID()}`,
    // Always the same one: DBOS only goes on with what was started with its own.
    applicationVersion: '1',
    logger: {
      debug() {},
      info() {},
      // While stopping, it warns about the flows that are left asleep. That is what they have to do.
      warn: (message) => void (isStopping || console.warn(message)),
      error: (message) => console.error(message),
    },
  })
  try {
    await DBOS.launch()
    const stopLooking = await lookForWork(options, flows)
    console.info('Worker en marcha.')
    return async () => {
      isStopping = true
      try {
        // Before anything else: whoever has the turn now may be handing out what this one would take.
        await DBOS.deactivateEventReceivers()
        await stopLooking()
        await flows.stop(turn.lost.aborted ? 0 : (options.graceMs ?? 10_000))
        await DBOS.shutdown()
      } finally {
        await turn.release()
      }
    }
  } catch (error) {
    // DBOS may already be going on with what another worker left.
    await flows.stop(0)
    await DBOS.shutdown()
    throw error
  }
}

/**
 * Gives the flows what has been asked for: now, as soon as something is saved and, in case a notice got
 * lost, once in a while. One company after another, so that all at once do not leave the API without
 * connections.
 */
async function lookForWork(
  { database, listCompanies, lookEveryMs = 5 * 60_000 }: WorkerOptions,
  flows: Flows,
) {
  const stopping = new AbortController()
  let last = Promise.resolve()
  const inTurn = (look: () => Promise<void>) => {
    last = last.then(async () => {
      if (stopping.signal.aborted) return
      await insist(look, stopping.signal).catch((error) => {
        if (!stopping.signal.aborted)
          console.error('No se ha podido mirar qué hay que hacer:', error)
      })
    })
  }
  const lookEverywhere = async (everything: boolean) => {
    for (const orgId of await listCompanies()) await flows.handOver(orgId, everything)
  }

  const stopListening = await database.listen('work', {
    onNotice: ({ orgId }) => inTurn(() => flows.handOver(orgId, false)),
    onReconnect: () => inTurn(() => lookEverywhere(false)),
  })
  const goRound = (everything: boolean) => {
    inTurn(() => flows.tidy())
    inTurn(() => lookEverywhere(everything))
  }
  goRound(true)
  const timer = setInterval(() => goRound(false), lookEveryMs)

  return async () => {
    stopping.abort()
    clearInterval(timer)
    await stopListening()
    await last
  }
}
