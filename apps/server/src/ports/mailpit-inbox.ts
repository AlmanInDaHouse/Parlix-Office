import PostalMime, { type Address, type Email } from 'postal-mime'
import * as z from 'zod'
import type { Envelope, InboxPort, Opened, ReceivedMail } from './inbox.ts'
import { openMailpitApi } from './our-mailpit.ts'

/** How many it asks for at once. Each time it asks for some of the last ones again: meanwhile, more may have come. */
const PAGE = 200
const SHARED = 20
/** As much as a mail with everything that it brings usually may have. It is all in memory while it is read. */
const BYTES_MAX = 25 * 1024 * 1024

/**
 * What the Mailpit of this computer has got, and no other (ADR 010). It only looks: nothing is deleted there, nor
 * marked as read, which is what asking for a message does. So it is the original that is asked for.
 */
export function openMailpitInbox({
  host = '127.0.0.1',
  apiPort,
}: {
  host?: string
  apiPort: number
}): InboxPort {
  const api = openMailpitApi({ host, apiPort })
  const list = async (start: number, limit: number, signal: AbortSignal) => {
    const query = { start: String(start), limit: String(limit) }
    const response = await api.get('messages', query, signal)
    return List.parse(await response.json())
  }

  return {
    async mark(signal) {
      const { total, messages } = await list(0, 1, signal)
      return `${total} ${messages[0]?.ID ?? ''}`
    },

    async since(at, signal) {
      await api.makeSureItIsOurs(signal)
      const found = new Map<string, Envelope>()
      for (let start = 0; ; start += PAGE - SHARED) {
        const { messages } = await list(start, PAGE, signal)
        for (const one of messages) if (one.Created > at) found.set(one.ID, toEnvelope(one))
        const last = messages.at(-1)
        if (!last || messages.length < PAGE || last.Created <= at) break
      }
      return [...found.values()].toSorted((one, other) => one.at.getTime() - other.at.getTime())
    },

    async open(envelope, signal) {
      await api.makeSureItIsOurs(signal)
      const response = await api.get(`message/${encodeURIComponent(envelope.id)}/raw`, {}, signal)
      if (!response.ok || !response.body) {
        throw new Error(`Mailpit no da el correo ${envelope.id}: ${response.status}`)
      }
      const raw = await readUpTo(response.body, BYTES_MAX)
      if (!raw) return closed(envelope, 'Es demasiado grande para abrirlo aquí.')
      try {
        return { mail: toMail(await PostalMime.parse(raw, LIMITS), envelope), problem: null }
      } catch {
        return closed(envelope, 'Viene roto, o hecho para que no se pueda abrir.')
      }
    },
  }
}

const LIMITS = {
  // What came inside is named, like any other file that comes with it, and nobody opens it.
  forceRfc822Attachments: true,
  maxNestingDepth: 50,
  maxPartCount: 1000,
  maxHeadersSize: 1024 * 1024,
}

const Party = z.object({ Name: z.string(), Address: z.string() })
const Parties = z
  .array(Party)
  .nullish()
  .transform((all) => all ?? [])
const Summary = z.object({
  ID: z.string(),
  MessageID: z.string(),
  From: Party.nullish(),
  To: Parties,
  Cc: Parties,
  /** Also whoever it was sent to without saying so. */
  Bcc: Parties,
  Subject: z.string(),
  Created: z.coerce.date(),
})
const List = z.object({ total: z.number(), messages: z.array(Summary) })

const toEnvelope = (found: z.output<typeof Summary>): Envelope => ({
  id: found.ID,
  at: found.Created,
  to: [...found.To, ...found.Cc, ...found.Bcc].map(({ Address }) => Address),
  messageId: found.MessageID,
  from: found.From ? { name: found.From.Name, email: found.From.Address } : null,
  subject: found.Subject,
})

/** One that nobody can read, with what was written outside. */
const closed = ({ messageId, from, subject }: Envelope, problem: string): Opened => ({
  mail: { messageId, from, subject, text: '', html: '', attachments: [], headers: new Map() },
  problem: `No se ha podido abrir el correo. ${problem} Está entero en el servidor de correo.`,
})

function toMail(email: Email, { messageId }: Envelope): ReceivedMail {
  const headers = new Map<string, string[]>()
  for (const { key, value } of email.headers) {
    headers.set(key, [...(headers.get(key) ?? []), value])
  }
  return {
    messageId: (email.messageId ?? messageId).trim().replace(/^<|>$/g, ''),
    from: senderIn(email.from),
    subject: email.subject ?? '',
    text: email.text ?? '',
    html: email.html ?? '',
    attachments: email.attachments.map(({ filename, mimeType, content }) => ({
      name: filename || `Sin nombre (${mimeType})`,
      bytes: typeof content === 'string' ? content.length : content.byteLength,
    })),
    headers,
  }
}

/** A single one. From several, or from one that can be read in two ways, there is nobody to answer. */
const senderIn = (from: Address | undefined): ReceivedMail['from'] =>
  from?.address ? { name: from.name, email: from.address } : null

/** All of it, or null as soon as there is more than that. */
async function readUpTo(body: ReadableStream<Uint8Array>, max: number) {
  const chunks: Uint8Array[] = []
  let bytes = 0
  for await (const chunk of body) {
    bytes += chunk.byteLength
    if (bytes > max) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
