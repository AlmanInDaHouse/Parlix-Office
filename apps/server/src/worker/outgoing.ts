import { type Database, insist, type Outside } from '../db/index.ts'
import { toDo, tryToSend } from '../outbox/attempt.ts'
import { accountsBox, companyBox, type Hold, type OutgoingBox } from '../outbox/box.ts'
import type { MailPort } from '../ports/mail.ts'
import { report } from '../report.ts'
import { looker } from './looker.ts'
import type { Session } from './session.ts'

/** Of each company. A hundred invitations at once do not leave everybody else without connections. */
const AT_ONCE = 4

/** What leaves, for as long as the session of a worker lasts. */
export interface Outgoing {
  /** Sends what a company has waiting or, without one, what the accounts have: now or when it is due. */
  look(orgId: string | null): void
  /** Looks at everything, in case a notice got lost. */
  lookEverywhere(): void
}

export interface OutgoingOptions {
  readonly database: Database
  readonly outside: Outside
  readonly session: Session
  readonly mail: MailPort
  readonly hold?: Hold | undefined
}

export function openOutgoing(options: OutgoingOptions): Outgoing {
  const { database, outside, hold, session } = options
  /** One for each, so that no company waits for another. */
  const lookers = new Map<string | null, () => void>()

  function lookerOf(orgId: string | null) {
    const box = orgId === null ? accountsBox(outside) : companyBox(database, orgId, hold)
    const look = lookers.get(orgId) ?? sender(box, options)
    lookers.set(orgId, look)
    return look
  }

  return {
    look: (orgId) => lookerOf(orgId)(),
    lookEverywhere: looker(async () => {
      lookerOf(null)()
      const { over, during } = session
      const companies = () => insist('la lista de empresas', outside.listCompanies, over)
      for (const orgId of await during(companies)) lookerOf(orgId)()
    }, session.over),
  }
}

/**
 * Gives a way to ask for a look at an outbox. It keeps nothing that cannot be lost: what there is to send, how
 * many times it has been tried and when to try again is there.
 */
function sender(box: OutgoingBox, { mail, session }: OutgoingOptions): () => void {
  const { over, during, check } = session
  /** What is being sent, and whether somebody has asked meanwhile to look at it again. */
  const inHand = new Map<string, boolean>()
  const timers = new Map<string, NodeJS.Timeout>()
  const few = atMost(AT_ONCE)
  over.addEventListener('abort', () => {
    for (const timer of timers.values()) clearTimeout(timer)
  })

  function plan(id: string, delaySeconds: number) {
    clearTimeout(timers.get(id))
    timers.set(id, setTimeout(() => void send(id), delaySeconds * 1000).unref())
  }

  async function send(id: string) {
    timers.delete(id)
    inHand.set(id, false)
    let next: number | null = null
    try {
      next = await few(() => during(() => tryToSend(box, id, { mail, over, check })))
    } catch (error) {
      report(`No se ha podido terminar el envío ${id}, y se mirará otra vez`, error)
    }
    const isAskedAgain = inHand.get(id)
    inHand.delete(id)
    if (next !== null || isAskedAgain) plan(id, next ?? 0)
  }

  return looker(async () => {
    const ofBox = () => insist(box.name, () => toDo(box), over)
    for (const { id, delaySeconds } of await during(ofBox)) {
      if (inHand.has(id)) inHand.set(id, true)
      else plan(id, delaySeconds)
    }
  }, over)
}

function atMost(limit: number) {
  let free = limit
  const waiting: (() => void)[] = []
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (free > 0) free--
    else await new Promise<void>((resolve) => waiting.push(resolve))
    try {
      return await work()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else free++
    }
  }
}
