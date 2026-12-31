import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { CUT_BEFORE_LEAVING, type Letter } from '../../src/ports/mail.ts'
import { createMailpit } from '../../src/ports/mailpit.ts'
import { leaveWitness, mailpitPorts, mailsTo, newAddress, readMail, tidyUp } from './mailpit.ts'
import { closeServers, type Lines, openDoor, openSmtpServer } from './smtp.ts'

beforeAll(leaveWitness)
afterEach(closeServers)
afterAll(tidyUp)

const letterTo = (to: string): Letter => ({
  messageId: `<${randomUUID()}@parlix-office.example>`,
  to,
  subject: 'Tu invitación a «Brisa Norte» · ñ',
  text: 'Entra aquí:\nhttp://localhost:5173/invitacion?id=1&otra=2\n.\nUna línea que empieza por punto.',
  html: '<p>Entra <a href="http://localhost:5173/invitacion?id=1&amp;otra=2">aquí</a></p>',
})
const TO_NOBODY = letterTo('alguien@example.com')
/** Nobody cuts it, and nobody calls it off. */
const freely = { signal: new AbortController().signal, confirm: async () => {} }
const mailpit = (options: Partial<Parameters<typeof createMailpit>[0]> = {}) =>
  createMailpit({ ...mailpitPorts(), storingMs: 100, ...options })

describe('sending', () => {
  it('gets to Mailpit as it was written', async () => {
    const letter = letterTo(newAddress('llega'))
    expect(await mailpit().send(letter, freely)).toEqual({ outcome: 'delivered' })
    const [found, ...others] = await mailsTo(letter.to)
    if (!found) throw new Error('No ha llegado')
    expect(others).toEqual([])
    const MessageID = letter.messageId.slice(1, -1)
    expect(found).toMatchObject({ Subject: letter.subject, MessageID })
    const mail = await readMail(found)
    const From = { Name: 'Parlix Office', Address: 'no-responder@parlix-office.example' }
    expect(mail.From).toEqual(From)
    expect(mail.Text.replaceAll('\r\n', '\n').trim()).toBe(letter.text)
    expect(mail.HTML.trim()).toBe(letter.html)
  })

  it('does not look at any other computer', () => {
    for (const host of ['smtp.example.com', '192.168.1.20', '0.0.0.0', 'localhost', '']) {
      expect(() => mailpit({ host }), host).toThrow('este ordenador')
    }
  })

  // It may be told to pass on what it gets, and it does not always say so when it is asked.
  it.each([
    ['of somebody else', { Label: '', MessageRelay: { Enabled: false } }, 'no contesta el Mailpit'],
    [
      'that passes on what it gets',
      { Label: 'parlix-office', MessageRelay: { Enabled: true } },
      'reenviar',
    ],
  ])('sends nothing through a Mailpit %s', async (_which, settings, reason) => {
    const { heard, port } = await openSmtpServer({})
    const api = createServer((_request, response) => response.end(JSON.stringify(settings)))
    await once(api.listen(0, '127.0.0.1'), 'listening')
    const { port: apiPort } = api.address() as AddressInfo
    expect(await mailpit({ smtpPort: port, apiPort }).send(TO_NOBODY, freely)).toEqual({
      outcome: 'postponed',
      reason: expect.stringContaining(reason),
    })
    api.closeAllConnections()
    api.close()
    expect(heard).toEqual([])
  })

  it('does not send a subject that would be read as another one', async () => {
    const letter = { ...letterTo(newAddress('disfrazado')), subject: 'Oferta =?utf-8?B?SG9sYQ==?=' }
    expect(await mailpit().send(letter, freely)).toMatchObject({ outcome: 'refused' })
    expect(await mailsTo(letter.to)).toEqual([])
  })

  it.each([
    '220 mail.example.com ESMTP Postfix',
    '220 prueba Mailpit ESMTP Service ready',
    '220 prueba Mailpit (el de otro) ESMTP Service ready',
  ])(
    'says nothing to a server that is not ours, although it is in this computer: %s',
    async (greeting) => {
      const { port, heard } = await openSmtpServer({ greeting })
      expect(await mailpit({ smtpPort: port }).send(TO_NOBODY, freely)).toEqual({
        outcome: 'postponed',
        reason: `En el puerto ${port} no contesta el Mailpit de Parlix Office, y el correo solo sale por él. Arráncalo con «pnpm infra:up».`,
      })
      expect(heard).toEqual([])
    },
  )

  it.each([
    ['two', 'uno@a.example, dos@b.example'],
    ['a group', 'grupo: uno@a.example, dos@b.example;'],
    ['one that says it is another', '"uno@a.example" <dos@b.example>'],
    ['one with a header behind', 'uno@a.example\r\nBcc: dos@b.example'],
    ['one with something that nobody sees', 'uno@a.example\u200b'],
    ['somebody without an address', 'MAILER-DAEMON'],
  ])('goes to one address, the one that people have read, and not to %s', async (_what, to) => {
    const { port, heard } = await openSmtpServer({})
    const reason = 'La dirección o el contenido no sirven para un correo.'
    const sent = await mailpit({ smtpPort: port }).send({ ...TO_NOBODY, to }, freely)
    expect(sent).toEqual({ outcome: 'refused', reason })
    expect(heard).toEqual([])
  })

  it('goes to nobody else either because of what it is about', async () => {
    const { port, heard } = await openSmtpServer({})
    const subject = 'Presupuesto\r\nBcc: otra@b.example'
    await mailpit({ smtpPort: port }).send({ ...TO_NOBODY, subject }, freely)
    expect(heard).toContain('Subject: Presupuesto Bcc: otra@b.example')
    expect(heard.filter((line) => /^(RCPT|To|Cc|Bcc)/i.test(line))).toEqual([
      `RCPT TO:<${TO_NOBODY.to}>`,
      `To: ${TO_NOBODY.to}`,
    ])
  })

  it('reads no file and opens no address, whatever it is given to send', async () => {
    const asked = vi.fn()
    const web = createServer((request, response) => {
      asked(request.url)
      response.end('lo de otra página')
    })
    web.listen(0, '127.0.0.1')
    await once(web, 'listening')
    const { port, heard } = await openSmtpServer({})
    const href = `http://127.0.0.1:${(web.address() as AddressInfo).port}/`
    for (const text of [{ path: fileURLToPath(import.meta.url) }, { href }]) {
      const letter = { ...TO_NOBODY, text: text as unknown as string }
      const sent = await mailpit({ smtpPort: port }).send(letter, freely)
      expect(sent).toEqual(CUT_BEFORE_LEAVING)
    }
    expect(heard).not.toContain('.')
    expect(heard.join('\n')).not.toContain('whatever it is given to send')
    expect(asked).not.toHaveBeenCalled()
    web.close()
  })

  it.each<[string, Lines, unknown]>([
    [
      'they do not want it',
      { RCPT: '550 5.1.1 No existe' },
      { outcome: 'refused', reason: 'No lo aceptan: «550 5.1.1 No existe».' },
    ],
    [
      'they do not want it once they have read it',
      { end: '554 5.7.1 Parece basura' },
      { outcome: 'refused', reason: 'No lo aceptan: «554 5.7.1 Parece basura».' },
    ],
    [
      'they cannot take it now',
      { RCPT: '451 4.3.0 Vuelve luego' },
      { outcome: 'postponed', reason: 'Ahora no lo aceptan: «451 4.3.0 Vuelve luego».' },
    ],
    [
      'there is no room for it',
      { end: '452 4.3.1 Sin sitio' },
      { outcome: 'postponed', reason: 'Ahora no lo aceptan: «452 4.3.1 Sin sitio».' },
    ],
    [
      'they hang up before greeting',
      { greeting: null },
      { outcome: 'postponed', reason: 'El correo no contesta.' },
    ],
    ['they hang up when they hear who it is for', { RCPT: null }, CUT_BEFORE_LEAVING],
    ['they hang up half way', { content: null }, CUT_BEFORE_LEAVING],
    ['they hang up without saying whether they have it', { end: null }, { outcome: 'unknown' }],
  ])('knows how it went when %s', async (_what, lines, delivery) => {
    const { port } = await openSmtpServer(lines)
    expect(await mailpit({ smtpPort: port }).send(TO_NOBODY, freely)).toEqual(delivery)
  })

  it('knows that it has not left when there is nobody there', async () => {
    const { port } = await openSmtpServer({})
    await closeServers()
    const nobody = { outcome: 'postponed', reason: 'El correo no contesta.' }
    expect(await mailpit({ smtpPort: port }).send(TO_NOBODY, freely)).toEqual(nobody)
  })

  it('hangs up when it is told to, and does not know how much of it they have got', async () => {
    const door = await openDoor(mailpitPorts().smtpPort)
    const letter = letterTo(newAddress('se-corta'))
    door.hold(letter.to, 'half')
    const stop = new AbortController()
    const { signal } = stop
    const sending = mailpit({ smtpPort: door.port }).send(letter, { ...freely, signal })
    await expect.poll(() => [...door.stopped]).toEqual([letter.to])
    stop.abort()
    expect(await sending).toEqual({ outcome: 'unknown' })
    expect(await mailpit().hasArrived(letter.messageId, new Date())).toBe(false)
  })

  it('asks for the last word when there is nothing left to say but that it is over', async () => {
    const { port, heard } = await openSmtpServer({})
    const door = await openDoor(port)
    door.hold(TO_NOBODY.to, 'nothing')
    const word = Promise.withResolvers<void>()
    const confirm = vi.fn(() => word.promise)
    const sending = mailpit({ smtpPort: door.port }).send(TO_NOBODY, { ...freely, confirm })
    await expect.poll(() => [...door.stopped]).toEqual([TO_NOBODY.to])
    // They may keep it waiting here for as long as they like, so it is too soon to ask.
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(confirm).not.toHaveBeenCalled()

    door.open()
    await expect.poll(() => confirm.mock.calls.length).toBe(1)
    // The line that closes the last of its parts.
    await expect.poll(() => heard.some((line) => /^--.+--$/.test(line))).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(heard).not.toContain('.')
    word.resolve()
    expect(await sending).toEqual({ outcome: 'delivered' })
    expect(heard).toContain('.')
  })

  it('does not leave if the last word is no', async () => {
    const letter = letterTo(newAddress('mejor-no'))
    const confirm = () => Promise.reject(new Error('mejor no'))
    expect(await mailpit().send(letter, { ...freely, confirm })).toEqual(CUT_BEFORE_LEAVING)
    expect(await mailpit().hasArrived(letter.messageId, new Date())).toBe(false)
  })
})

describe('asking whether it got there', () => {
  it('says so when it is there, although its sender did not hear', async () => {
    const door = await openDoor(mailpitPorts().smtpPort)
    const letter = letterTo(newAddress('sin-oir'))
    door.hold(letter.to, 'unheard')
    const stop = new AbortController()
    const { signal } = stop
    const sending = mailpit({ smtpPort: door.port }).send(letter, { ...freely, signal })
    await expect.poll(() => [...door.stopped]).toEqual([letter.to])
    stop.abort()
    expect(await sending).toEqual({ outcome: 'unknown' })
    expect(await mailpit().hasArrived(letter.messageId, new Date())).toBe(true)
  })

  describe('to one that says what the test wants', () => {
    const triedAt = new Date()
    const at = (ms: number) => ({ Created: new Date(triedAt.getTime() + ms).toISOString() })
    /** What it has, from the newest to the oldest, and what it finds each time that it is searched. */
    async function ask(all: { Created: string }[], ...searches: { Created: string }[][]) {
      const api = createServer((request, response) => {
        const found = request.url?.includes('/search') ? (searches.shift() ?? []) : all.slice(-1)
        response.end(JSON.stringify({ total: all.length, messages: found }))
      })
      api.listen(0, '127.0.0.1')
      await once(api, 'listening')
      const { port } = api.address() as AddressInfo
      const asked = mailpit({ apiPort: port, storingMs: 1 })
      const answer = await asked.hasArrived(TO_NOBODY.messageId, triedAt)
      api.closeAllConnections()
      api.close()
      return answer
    }

    it('that it is not there is only an answer while what came before it still is', async () => {
      expect(await ask([at(5000), at(-5000)])).toBe(false)
      expect(await ask([at(5000)])).toBe(null)
      expect(await ask([])).toBe(null)
    })

    it('it is given a moment to have in its list what it has just taken', async () => {
      expect(await ask([at(10), at(-5000)], [], [at(10)])).toBe(true)
    })
  })

  it('nor does it know if nobody answers, or if they answer something else', async () => {
    const { port } = await openSmtpServer({})
    const lost = mailpit({ apiPort: port, storingMs: 1 })
    expect(await lost.hasArrived(TO_NOBODY.messageId, new Date())).toBe(null)
    await closeServers()
    expect(await lost.hasArrived(TO_NOBODY.messageId, new Date())).toBe(null)
  })
})
