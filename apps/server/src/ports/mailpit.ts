import { connect, type Socket } from 'node:net'
import { Readable } from 'node:stream'
import { setTimeout as wait } from 'node:timers/promises'
import { createTransport } from 'nodemailer'
import * as z from 'zod'
import { CUT_BEFORE_LEAVING, type Delivery, type MailPort } from './mail.ts'

/** By address and never by name, because a name can be pointed anywhere. */
const THIS_COMPUTER = new Set(['127.0.0.1', '::1'])
const FROM = { name: 'Parlix Office', address: 'no-responder@parlix-office.example' }

/**
 * One address and nothing else, because a person has read it: with a comma it would go to two, and with a name
 * in front it could say one and go to another. Which ones exist is for whoever takes it to say.
 */
const ONE_ADDRESS = /^[^\s\p{C}<>()[\],;:"\\@]+@[^\s\p{C}<>()[\],;:"\\@]+$/u
const NOT_FIT: Delivery = {
  outcome: 'refused',
  reason: 'La dirección o el contenido no sirven para un correo.',
}

/** What ours is called: the ones who start it say so too (`scripts/infra.ts` and `infra/compose.yaml`). */
const OURS = 'parlix-office'

const GREETING_MS = 5000
const SILENCE_MS = 20_000
const ANSWER_MS = 10_000

export interface MailpitOptions {
  host?: string
  smtpPort: number
  /** Where one can ask it what it has got. */
  apiPort: number
  /** How long it may take to have a mail in its list after saying that it has it. */
  storingMs?: number
}

/**
 * The only place mail goes to (ADR 010): Mailpit takes everything and delivers nothing, unless it is told to
 * pass it on, and it does not always say so. So this refuses to look at any other computer and, on this one,
 * at any server that is not the Mailpit that we start, which has been told nothing of the kind. It is known by
 * its label. Going round it takes doing it on purpose: no variable that was there for something else is enough.
 */
export function createMailpit({
  host = '127.0.0.1',
  smtpPort,
  apiPort,
  storingMs = 2500,
}: MailpitOptions): MailPort {
  if (!THIS_COMPUTER.has(host)) {
    throw new Error(`El correo solo sale hacia este ordenador, y «${host}» no lo es.`)
  }
  const api = `http://${host.includes(':') ? `[${host}]` : host}:${apiPort}/api/v1`

  async function ask(path: string, query: Record<string, string>) {
    const response = await fetch(`${api}/${path}?${new URLSearchParams(query)}`, {
      signal: AbortSignal.timeout(ANSWER_MS),
    })
    return List.parse(await response.json())
  }

  async function makeSureItKeepsEverything(signal: AbortSignal) {
    const response = await fetch(`${api}/webui`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_MS)]),
    })
    const { Label, MessageRelay } = Settings.parse(await response.json())
    if (Label !== OURS) throw new NotMailpit(notOurs(apiPort))
    if (MessageRelay.Enabled) {
      throw new NotMailpit(
        'Mailpit está puesto para reenviar lo que recibe, y de aquí no puede salir nada.',
      )
    }
  }

  return {
    async send(letter, { signal, confirm }) {
      if (!ONE_ADDRESS.test(letter.to) || letter.subject.includes('=?')) return NOT_FIT
      let socket: Socket
      try {
        await makeSureItKeepsEverything(signal)
        socket = await greetedBy(host, smtpPort, signal)
      } catch (error) {
        const reason = error instanceof NotMailpit ? error.message : 'El correo no contesta.'
        return { outcome: 'postponed', reason }
      }
      let mayHaveLeft = false
      try {
        const transport = createTransport({
          host,
          port: smtpPort,
          getSocket: (_options, done) => done(null, { connection: socket }),
          greetingTimeout: GREETING_MS,
          socketTimeout: SILENCE_MS,
          ignoreTLS: true,
          // Whatever a mail says, sending it reads no file and opens no address.
          disableFileAccess: true,
          disableUrlAccess: true,
        })
        // It becomes a mail with the dot that Nodemailer writes when this is over. It has to be something that
        // is only read as it is sent: a `Transform` gets to its end before anybody has asked for any of it.
        transport.use('stream', (mail, done) => {
          mail.message.processFunc((content) =>
            Readable.from(
              (async function* () {
                yield* content
                await confirm()
                mayHaveLeft = true
              })(),
            ),
          )
          done()
        })
        await transport.sendMail({ from: FROM, ...letter, signal })
        return { outcome: 'delivered' }
      } catch (error) {
        return deliveryAfter(error as SendingError, mayHaveLeft)
      } finally {
        socket.destroy()
      }
    },

    async hasArrived(messageId, triedAt) {
      const query = `message-id:"${messageId.replace(/[<>"]/g, '')}"`
      const isThere = async () => (await ask('search', { query, limit: '1' })).messages.length > 0
      try {
        if (await isThere()) return true
        await wait(storingMs)
        if (await isThere()) return true
        // It forgets the oldest ones, and all of them if it is told to. While it still has something from
        // before the try, it has everything since.
        const { total } = await ask('messages', { limit: '1' })
        const start = String(Math.max(total - 1, 0))
        const [oldest] = (await ask('messages', { start, limit: '1' })).messages
        return oldest && oldest.Created < triedAt ? false : null
      } catch {
        return null
      }
    },
  }
}

const List = z.object({
  total: z.number(),
  messages: z.array(z.object({ Created: z.coerce.date() })),
})

const Settings = z.object({
  Label: z.string(),
  MessageRelay: z.object({ Enabled: z.boolean() }),
})

const notOurs = (port: number) =>
  `En el puerto ${port} no contesta el Mailpit de Parlix Office, y el correo solo sale por él. Arráncalo con «pnpm infra:up».`

/** Or one that does not do what it is there for. */
class NotMailpit extends Error {}

/** A connection to Mailpit, which says who it is before anybody says anything to it. */
function greetedBy(host: string, port: number, signal: AbortSignal): Promise<Socket> {
  const { promise, resolve, reject } = Promise.withResolvers<Socket>()
  const socket = connect({ host, port })
  const giveUp = AbortSignal.any([signal, AbortSignal.timeout(GREETING_MS)])
  let said = Buffer.alloc(0)
  const fail = (error: Error) => {
    socket.destroy()
    reject(error)
  }
  const onAbort = () => fail(new Error('Nadie ha saludado a tiempo'))
  const onClose = () => fail(new Error('Ha colgado antes de saludar'))
  const onData = (chunk: Buffer) => {
    said = Buffer.concat([said, chunk])
    if (!said.includes('\n') && said.length < 1000) return
    socket.pause()
    socket.off('data', onData).off('error', fail).off('close', onClose)
    giveUp.removeEventListener('abort', onAbort)
    const greeting = said.toString('latin1')
    if (!/^220[ -]/.test(greeting) || !greeting.includes(`Mailpit (${OURS})`)) {
      return fail(new NotMailpit(notOurs(port)))
    }
    // Whoever sends the mail expects to be greeted too.
    socket.unshift(said)
    resolve(socket)
  }
  if (giveUp.aborted) onAbort()
  else giveUp.addEventListener('abort', onAbort, { once: true })
  socket.on('data', onData).on('error', fail).on('close', onClose)
  return promise
}

interface SendingError extends Error {
  code?: string
  /** What the server said, when it said something. */
  responseCode?: number
  response?: string
}

/**
 * An answer is an answer. Without one, it depends on whether the last word had been given: from then on, they may
 * have taken it before we heard.
 */
function deliveryAfter(
  { code, responseCode = 0, response = '' }: SendingError,
  mayHaveLeft: boolean,
): Delivery {
  if (responseCode >= 500)
    return { outcome: 'refused', reason: `No lo aceptan: ${quote(response)}` }
  if (responseCode >= 400) {
    return { outcome: 'postponed', reason: `Ahora no lo aceptan: ${quote(response)}` }
  }
  if (code === 'EENVELOPE' || code === 'EMESSAGE') return NOT_FIT
  return mayHaveLeft ? { outcome: 'unknown' } : CUT_BEFORE_LEAVING
}

const quote = (text: string) =>
  `«${text
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
    .trim()
    .slice(0, 300)}».`
