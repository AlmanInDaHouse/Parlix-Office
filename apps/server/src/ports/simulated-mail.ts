import { CUT_BEFORE_LEAVING, type Delivery, type Letter, type MailPort } from './mail.ts'

/** `unheard`: it gets there, and whoever sent it does not get to know. A function, whatever the test wants. */
export type Planned = Delivery | 'unheard' | (() => Promise<Delivery>)

export interface SimulatedMail extends MailPort {
  /** What has got there, in order. */
  readonly inbox: Letter[]
  /** How it goes with the next one for an address. With nothing left to say, they get there. */
  plan(to: string, next: Planned): void
  /** Whether it can tell that a mail did not get there. */
  remembers: boolean
}

/** A mail server without a network, for the tests: it does what it is told and keeps what it gets. */
export function createSimulatedMail(): SimulatedMail {
  const inbox: Letter[] = []
  const planned = new Map<string, Planned[]>()
  return {
    inbox,
    plan: (to, next) => void planned.set(to, [...(planned.get(to) ?? []), next]),
    remembers: true,

    async send(letter, { confirm }) {
      const next = planned.get(letter.to)?.shift() ?? { outcome: 'delivered' }
      const delivery = typeof next === 'function' ? await next() : next
      if (delivery !== 'unheard' && delivery.outcome !== 'delivered') return delivery
      try {
        await confirm()
      } catch {
        return CUT_BEFORE_LEAVING
      }
      inbox.push(letter)
      return delivery === 'unheard' ? { outcome: 'unknown' } : delivery
    },

    async hasArrived(messageId) {
      if (inbox.some((letter) => letter.messageId === messageId)) return true
      return this.remembers ? false : null
    },
  }
}
