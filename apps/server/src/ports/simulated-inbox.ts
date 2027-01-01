import { randomUUID } from 'node:crypto'
import type { Envelope, InboxPort, Opened, ReceivedMail } from './inbox.ts'

/** What somebody sends. What is left out is as in any other mail. */
export interface Arriving
  extends Partial<Omit<ReceivedMail, 'headers' | 'from'>>,
    Partial<Pick<Envelope, 'id' | 'at'>> {
  from: { name?: string; email: string } | null
  to: string | string[]
  headers?: Record<string, string>
}

export interface SimulatedInbox extends InboxPort {
  /** Somebody writes. Gives the id of the message. */
  arrive(mail: Arriving): string
  /** For a test to get in the way of whoever opens one. */
  beforeOpening: (envelope: Envelope) => Promise<Opened | undefined>
  /** How many times it has been asked for each thing. */
  readonly asked: { mark: number; since: number; open: number }
}

/** A mailbox without a network, for the tests: it has what they put in it. */
export function createSimulatedInbox(): SimulatedInbox {
  const kept: { envelope: Envelope; mail: ReceivedMail }[] = []
  const asked = { mark: 0, since: 0, open: 0 }
  return {
    asked,
    beforeOpening: async () => undefined,

    arrive({ id = randomUUID(), at = new Date(), to, from, headers = {}, ...content }) {
      const mail: ReceivedMail = {
        subject: '',
        text: '',
        html: '',
        attachments: [],
        messageId: `${randomUUID()}@cliente.example`,
        ...content,
        from: from && { name: '', ...from },
        headers: new Map(
          Object.entries(headers).map(([name, value]) => [name.toLowerCase(), [value]]),
        ),
      }
      const { messageId, subject } = mail
      kept.push({
        envelope: { id, at, to: [to].flat(), messageId, from: mail.from, subject },
        mail,
      })
      return messageId
    },

    async mark() {
      asked.mark++
      return `${kept.length}`
    },
    async since(at) {
      asked.since++
      return kept
        .map(({ envelope }) => envelope)
        .filter((one) => one.at > at)
        .toSorted((one, other) => one.at.getTime() - other.at.getTime())
    },
    async open(envelope) {
      asked.open++
      const instead = await this.beforeOpening(envelope)
      if (instead) return instead
      const found = kept.find((one) => one.envelope.id === envelope.id)
      if (!found) throw new Error('Ese correo no está')
      return { mail: found.mail, problem: null }
    },
  }
}
