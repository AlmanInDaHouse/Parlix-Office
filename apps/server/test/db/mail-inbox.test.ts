import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createTransport } from 'nodemailer'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { whyUnanswered } from '../../src/modules/comms/automatic.ts'
import type { Envelope } from '../../src/ports/inbox.ts'
import { createMailpit } from '../../src/ports/mailpit.ts'
import { openMailpitInbox } from '../../src/ports/mailpit-inbox.ts'
import { mailpitPorts, mailsTo, newAddress, tidyUp } from './mailpit.ts'

// What comes in from the Mailpit of this computer, and from no other (ADR 010).

const never = new AbortController().signal
const inbox = (options: Partial<Parameters<typeof openMailpitInbox>[0]> = {}) =>
  openMailpitInbox({ apiPort: mailpitPorts().apiPort, ...options })

const servers = new Set<Server>()
afterEach(() => {
  for (const server of servers) {
    server.closeAllConnections()
    server.close()
  }
  servers.clear()
})
afterAll(tidyUp)

/** A mail as whoever sends it writes it, whatever there is in it. */
async function send(to: string, raw: string, envelope: { from: string; to: string[] }) {
  const transport = createTransport({
    host: '127.0.0.1',
    port: mailpitPorts().smtpPort,
    ignoreTLS: true,
  })
  await transport.sendMail({ envelope, raw: raw.replaceAll('\n', '\r\n') })
  await expect.poll(async () => (await mailsTo(to)).length).toBe(1)
}
const found = async (to: string, port = inbox()) => {
  const all = await port.since(new Date(Date.now() - 60_000), never)
  const [one, ...more] = all.filter((envelope) => envelope.to.includes(to))
  if (!one || more.length > 0) throw new Error(`Hay ${more.length + (one ? 1 : 0)} correos`)
  return one
}

describe('with ours', () => {
  it('a mail is read as it came, and there it is neither deleted nor marked as read', async () => {
    const to = newAddress('entra')
    const id = `${randomUUID()}@cliente.example`
    await send(
      to,
      `From: =?utf-8?Q?In=C3=A9s?= Vidal <ines@cliente.example>
To: ${to}
Subject: =?utf-8?Q?Aire_para_la_oficina_=E2=82=AC?=
Message-ID: <${id}>
In-Reply-To: <anterior@cliente.example>
References: <primero@cliente.example>
 <anterior@cliente.example>
Precedence: bulk
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="x"

--x
Content-Type: text/plain; charset=iso-8859-1
Content-Transfer-Encoding: quoted-printable

Hola, ma=F1ana.
--x
Content-Type: application/pdf; name="plano.pdf"
Content-Disposition: attachment; filename="plano.pdf"
Content-Transfer-Encoding: base64

SG9sYQ==
--x
Content-Type: message/rfc822

From: otro@trampa.example
Subject: Dentro

Lo de dentro.
--x--
`,
      { from: 'ines@cliente.example', to: [to] },
    )
    const envelope = await found(to)
    const { mail, problem } = await inbox().open(envelope, never)
    expect(problem).toBeNull()
    expect(mail).toMatchObject({
      messageId: id,
      from: { name: 'Inés Vidal', email: 'ines@cliente.example' },
      subject: 'Aire para la oficina €',
    })
    expect(mail.text.trim()).toBe('Hola, mañana.')
    expect(mail.headers.get('in-reply-to')).toEqual(['<anterior@cliente.example>'])
    expect(mail.headers.get('references')?.[0]).toMatch(/<primero@.+>\s+<anterior@.+>/)
    expect(mail.headers.get('precedence')).toEqual(['bulk'])
    // What comes inside is named, and what it says is nowhere.
    expect(mail.attachments).toMatchObject([{ name: 'plano.pdf', bytes: 4 }, {}])
    expect(JSON.stringify([...mail.headers, mail.text, mail.html])).not.toContain('Lo de dentro')

    const [after] = (await mailsTo(to)) as unknown as { Read: boolean }[]
    expect(after?.Read).toBe(false)
  })

  it('what we answer says what it answers and that a machine writes it, and nobody here would answer it', async () => {
    const to = newAddress('vuelve')
    const address = newAddress('clientes')
    const first = `<${randomUUID()}@cliente.example>`
    const last = `<${randomUUID()}@cliente.example>`
    const sent = await createMailpit(mailpitPorts()).send(
      {
        messageId: `<${randomUUID()}@parlix-office.example>`,
        from: { name: 'Agente de atención · Brisa Norte', address },
        to,
        subject: 'Re: Aire',
        text: 'Hola.',
        html: '<p>Hola.</p>',
        answers: { messageId: last, references: [first, last] },
      },
      { signal: never, confirm: async () => {} },
    )
    expect(sent).toEqual({ outcome: 'delivered' })
    const { mail } = await inbox().open(await found(to), never)
    expect(mail.from).toEqual({ name: 'Agente de atención · Brisa Norte', email: address })
    expect(mail.headers.get('in-reply-to')).toEqual([last])
    expect(mail.headers.get('references')?.[0]?.split(/\s+/)).toEqual([first, last])
    expect(mail.headers.get('auto-submitted')).toEqual(['auto-replied'])
    expect(whyUnanswered(mail, 'otra@prueba.example')).toMatch(/una máquina/)
  })

  it('it is for whoever it was sent to, also without saying so', async () => {
    const [open, hidden] = [newAddress('a-la-vista'), newAddress('oculto')]
    const raw = `From: a@cliente.example\nTo: ${open}\nSubject: Copia\nMessage-ID: <${randomUUID()}@x>\n\nHola\n`
    await send(open, raw, { from: 'a@cliente.example', to: [open, hidden] })
    expect((await found(hidden)).id).toBe((await found(open)).id)
  })

  it.each([
    ['nobody', ''],
    ['two at once', 'From: a@cliente.example, b@cliente.example\n'],
    ['one that can be read in two ways', 'From: <a@cliente.example> <b@trampa.example>\n'],
  ])('from %s there is nobody to answer', async (_who, from) => {
    const to = newAddress('sin-remitente')
    const raw = `${from}To: ${to}\nSubject: Nadie\nMessage-ID: <${randomUUID()}@x>\n\nHola\n`
    await send(to, raw, { from: 'a@cliente.example', to: [to] })
    const { mail } = await inbox().open(await found(to), never)
    // Of two, either none or the first one: never one that is not there, nor a mix of both.
    expect([undefined, 'a@cliente.example']).toContain(mail.from?.email)
    if (from.includes('<')) expect(mail.from).toBeNull()
  })
})

describe('with one that says what the test wants', () => {
  const OURS = { Label: 'parlix-office', MessageRelay: { Enabled: false } }
  const summary = (index: number) => ({
    ID: `m${index}`,
    MessageID: `${index}@x`,
    From: { Name: '', Address: 'a@cliente.example' },
    To: [{ Name: '', Address: 'b@prueba.example' }],
    Cc: null,
    Bcc: [],
    Subject: `Correo ${index}`,
    Created: new Date(index * 1000).toISOString(),
  })
  const envelope: Envelope = {
    id: 'm1',
    at: new Date(1000),
    to: ['b@prueba.example'],
    messageId: '1@x',
    from: { name: '', email: 'a@cliente.example' },
    subject: 'Correo 1',
  }
  async function openApi({
    settings = OURS,
    many = 0,
    raw = (response) => response.end(''),
  }: {
    settings?: unknown
    many?: number
    raw?: (response: ServerResponse) => unknown
  }) {
    const asked: string[] = []
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? '', 'http://x')
      asked.push(`${request.method} ${url.pathname}`)
      if (url.pathname.endsWith('/webui')) return response.end(JSON.stringify(settings))
      if (url.pathname.endsWith('/raw')) return raw(response)
      const [start, limit] = ['start', 'limit'].map((name) => Number(url.searchParams.get(name)))
      const all = Array.from({ length: many }, (_, index) => summary(many - index))
      const messages = all.slice(start, (start ?? 0) + (limit ?? 0))
      return response.end(JSON.stringify({ total: many, messages }))
    })
    servers.add(server)
    await once(server.listen(0, '127.0.0.1'), 'listening')
    return { asked, port: inbox({ apiPort: (server.address() as AddressInfo).port }) }
  }

  it('there is no way to ask another computer', () => {
    for (const host of ['mail.example.com', '192.168.1.20', '0.0.0.0', 'localhost', '']) {
      expect(() => inbox({ host }), host).toThrow('este ordenador')
    }
  })

  it('nothing is taken from a Mailpit of somebody else, nor from one that passes on what it gets', async () => {
    for (const settings of [
      { ...OURS, Label: '' },
      { ...OURS, Label: 'otro' },
      { ...OURS, MessageRelay: { Enabled: true } },
      {},
    ]) {
      const { port, asked } = await openApi({ settings, many: 3 })
      await expect(port.since(new Date(0), never)).rejects.toThrow()
      await expect(port.open(envelope, never)).rejects.toThrow()
      expect(asked.filter((one) => !one.endsWith('/webui'))).toEqual([])
    }
  })

  it('however many there are, all of them come in once, the oldest first, and nothing from before', async () => {
    const { port, asked } = await openApi({ many: 950 })
    const all = await port.since(new Date(100 * 1000), never)
    expect(all.map(({ id }) => id)).toEqual(Array.from({ length: 850 }, (_, i) => `m${i + 101}`))
    // And nothing is changed there.
    expect(asked.every((one) => one.startsWith('GET '))).toBe(true)
    expect(await port.mark(never)).toBe('950 m950')
  })

  it('one that never ends is left closed, without waiting for all of it', async () => {
    const chunk = Buffer.alloc(1024 * 1024, 'a')
    let sent = 0
    const { port } = await openApi({
      raw(response) {
        response.write('Subject: Enorme\r\n\r\n')
        const more = () => {
          while (!response.destroyed && ++sent < 500) if (!response.write(chunk)) return
          response.end()
        }
        response.on('drain', more)
        more()
      },
    })
    const { mail, problem } = await port.open(envelope, never)
    expect(problem).toMatch(/demasiado grande/)
    expect(mail).toMatchObject({ messageId: '1@x', subject: 'Correo 1', text: '' })
    expect(sent).toBeLessThan(100)
  })

  it('one made so that it cannot be opened is left closed, and one that is broken says what it can', async () => {
    const nested = Array.from(
      { length: 400 },
      (_, i) => `Content-Type: multipart/mixed; boundary="b${i}"\r\n\r\n--b${i}\r\n`,
    ).join('')
    const closed = await openApi({ raw: (response) => response.end(nested) })
    expect((await closed.port.open(envelope, never)).problem).toMatch(/Viene roto/)
    const broken =
      'From: a@cliente.example\r\nContent-Type: multipart/mixed; boundary="x"\r\n\r\n--x\r\nContent-Transfer-Encoding: base64\r\n\r\n%%%%\r\n'
    const half = await openApi({ raw: (response) => response.end(Buffer.from(broken)) })
    expect(await half.port.open(envelope, never)).toMatchObject({
      problem: null,
      mail: { from: { email: 'a@cliente.example' } },
    })
  })

  it('one that is not there any more is not taken for an empty one', async () => {
    const { port } = await openApi({
      raw(response) {
        response.statusCode = 404
        response.end('message not found')
      },
    })
    await expect(port.open(envelope, never)).rejects.toThrow(/404/)
  })
})

it('that a mail did not get there is not believed of a Mailpit of somebody else', async () => {
  const at = new Date(Date.now() - 60_000).toISOString()
  for (const Label of ['', 'otro']) {
    const api = createServer((request, response) =>
      response.end(
        JSON.stringify(
          request.url?.includes('/webui')
            ? { Label, MessageRelay: { Enabled: false } }
            : request.url?.includes('/search')
              ? { total: 1, messages: [] }
              : { total: 1, messages: [{ Created: at }] },
        ),
      ),
    )
    servers.add(api)
    await once(api.listen(0, '127.0.0.1'), 'listening')
    const { port: apiPort } = api.address() as AddressInfo
    const asked = createMailpit({ ...mailpitPorts(), apiPort, storingMs: 1 })
    expect(await asked.hasArrived('<una@parlix-office.example>', new Date())).toBeNull()
  }
})
