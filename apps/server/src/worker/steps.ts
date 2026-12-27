import { AsyncLocalStorage } from 'node:async_hooks'
import { setImmediate as letOthersGo } from 'node:timers/promises'
import { DBOS } from '@dbos-inc/dbos-sdk'
import { isOutage } from '../db/index.ts'
import type { AsJson, Flow, FlowRun } from '../flows/index.ts'
import { report, SafeError } from '../report.ts'
import { type Claim, type Done, NotOurs } from './claim.ts'
import { forEver, type Session } from './session.ts'

export const WAKE = 'wake'
const NOBODY = 'nobody'
const WAIT = 'waitForWake'

/** What a flow gets to know of a step that went wrong. The rest is in the console. */
class StepFailed extends SafeError {
  constructor(step: string) {
    super(`Falla el paso «${step}»`)
  }
}

/** While the code of a flow is running, how to break that flow. Nothing while it is ours or of DBOS. */
const itsFlow = new AsyncLocalStorage<{
  /** It goes no further than what it is doing. */
  breakIt(error: unknown): void
  /** It is over as it is, whatever it is doing. */
  close(): Promise<void>
} | null>()

/**
 * For `unhandledRejection`: what fails in the code of a flow without anybody waiting for it. By itself it
 * would end the process, with the flows of everybody, and again every time that this one is taken up. What
 * does not come from there still does.
 */
export function breakItsFlow(error: unknown) {
  const flow = itsFlow.getStore()
  if (!flow) throw error
  // The step to which it belongs gets to know as well, and is done again.
  if (!isOutage(error)) flow.breakIt(error)
}

/**
 * For `uncaughtException`: what comes out of the code of a flow without anywhere to go, like the error of a
 * connection to which nobody listens. The process has to end, because nobody knows how it is left, but
 * not before this: the next one would take up that flow, and end as well, and nobody else would get
 * anything done. It does not wait for what the flow is doing, which may be waiting for just that.
 */
export async function closeItsFlow(): Promise<void> {
  await itsFlow.getStore()?.close()
}

/**
 * Does a flow, step by step. It fails if its code does, or if it does not keep the rules, whatever it makes
 * of that. DBOS remembers which steps are done, and gets nothing else: what they are called and what they
 * gave stays in our database, where each company sees its own.
 *
 * `leave` is for whatever goes wrong that is not the fault of the flow, which does not get to know.
 */
export async function takeSteps(
  one: Flow,
  { place, done: before, ...claim }: Claim,
  { over, during }: Session,
  leave: (error?: unknown) => Promise<never>,
): Promise<void> {
  let count = 0
  let doing: string | null = null
  let ending: Promise<unknown> = Promise.resolve()
  let isOver = false
  let isBroken = false
  const broken = Promise.withResolvers<never>()

  /** The first thing that is wrong is what counts: the rest comes from there. */
  function breakIt(error: unknown) {
    if (isBroken) return
    if (isOver) {
      return report(`Falla algo que el flujo ${place.name} (${place.id}) dejó sin esperar`, error)
    }
    isBroken = true
    broken.reject(error)
  }

  /**
   * One at a time. Two at once would be numbered by chance, and after a restart one would get what the
   * other one gave; and one within another needs two connections, so that a few leave nobody with any.
   */
  function inTurn<T>(step: string, work: () => Promise<T>): Promise<T> {
    if (isOver && doing === null) return forEver()
    if (doing !== null) {
      breakIt(
        new SafeError(
          `El paso «${step}» empieza sin que haya acabado «${doing}». Van de uno en uno: espera a cada uno con «await», no metas uno dentro de otro y haz en un solo paso lo que pueda ir a la vez`,
        ),
      )
    }
    if (isBroken) return handled(refuse())
    doing = step
    const result = itsFlow.run(null, work).finally(() => {
      doing = null
    })
    ending = result
    return handled(result)
  }

  /** Not at once: code that tries again and again would not let anything else in this process go on. */
  async function refuse() {
    await letOthersGo()
    return broken.promise
  }

  const once = <T>(step: string, attempt: (number: number) => Promise<Done>) =>
    inTurn(step, async () => {
      const number = ++count
      let done = before.get(number)
      if (!done || done.name === step) {
        // DBOS would write down what this throws, and give it back for ever. It gets around it instead.
        const problem = Promise.withResolvers<never>()
        const work = async () => {
          try {
            done ??= await attempt(number)
          } catch (error) {
            problem.reject(error)
            await forEver()
          }
        }
        await during(() =>
          Promise.race([DBOS.runStep(work, { name: 'step' }), problem.promise]),
        ).catch(leave)
      }
      return give<T>(done, number, step)
    })

  async function give<T>(done: Done | undefined, number: number, step: string) {
    // DBOS says that it is done, and our database knows nothing about it: it comes from an older copy.
    if (!done) return leave()
    if (done.name !== step) {
      throw new SafeError(
        `Ha cambiado de pasos: el ${number} era «${done.name}» y ahora es «${step}»`,
      )
    }
    if (done.failed) throw new StepFailed(step)
    return done.result as AsJson<T>
  }

  /**
   * What a step does may fail, and that is written down. Being cut is not failing, nor is not being ours,
   * nor that our database does not answer to what a step outside asks it: it is done again later.
   */
  async function unlessItFails(number: number, step: string, work: () => Promise<Done>) {
    try {
      return await work()
    } catch (error) {
      if (over.aborted || error instanceof NotOurs || isOutage(error)) throw error
      report(`Falla el paso «${step}» del flujo ${place.name} (${place.id})`, error)
      return claim.fail(number, step)
    }
  }

  async function close() {
    console.error(`Viene del flujo ${place.name} (${place.id})`)
    await claim.close('broken')
    console.error('Ese flujo se queda roto, y no se vuelve a empezar')
  }
  const itsCode =
    <A extends unknown[], T>(code: (...args: A) => Promise<T>) =>
    (...args: A) =>
      itsFlow.run({ breakIt, close }, async () => code(...args))

  const flow: FlowRun = {
    orgId: place.orgId,

    withOrg: (step, change) =>
      once(step, (number) =>
        unlessItFails(number, step, () => claim.save(number, step, itsCode(change))),
      ),

    step: (step, work) =>
      once(step, (number) =>
        unlessItFails(number, step, async () => {
          await claim.check()
          const result = await withItsSignal(over, itsCode(work))
          return claim.save(number, step, async () => result)
        }),
      ),

    waitForWake: (seconds) =>
      inTurn(WAIT, async () => {
        const number = ++count
        let done = before.get(number)
        if (!done || done.name === WAIT) {
          // One that is over neither waits again nor takes what came for the next one. This is not
          // `during` anything: it may last for days, and nobody stops for it.
          const message = await DBOS.recv(done ? NOBODY : WAKE, done ? 0 : seconds).catch(leave)
          done ??= await during(() => claim.hear(number, WAIT, message !== null)).catch(leave)
        }
        return give<boolean>(done, number, WAIT)
      }),
  }

  async function end() {
    if (doing !== null) {
      breakIt(new SafeError(`Acaba sin esperar al paso «${doing}»: le falta un «await»`))
    }
    isOver = true
    // So that it is not saved once the flow is over. Not a wait, which may last for days.
    if (doing !== null && doing !== WAIT) await ending.catch(() => {})
    if (isBroken) await broken.promise
  }

  const running = itsCode(() => one.run(flow, place.id))().catch(breakIt)
  // Once it is broken nobody waits for its code, which may not even know.
  await Promise.race([running, broken.promise]).catch(() => {})
  await end()
}

/** For what its owner may forget to wait for: without anybody to be told, it would end the process. */
function handled<T>(result: Promise<T>) {
  result.catch(() => {})
  return result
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
