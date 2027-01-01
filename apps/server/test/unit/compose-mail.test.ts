import { describe, expect, it } from 'vitest'
import { composeMail, composeSubject } from '../../src/outbox/index.ts'

const mail = (over: Partial<Parameters<typeof composeMail>[0]> = {}) =>
  composeMail({
    to: 'ana@prueba.example',
    subject: 'Entra en Brisa Norte',
    paragraphs: ['Marta te invita a Brisa Norte.'],
    action: { label: 'Aceptar la invitación', url: 'http://localhost:5173/invitacion/7?a=1&b=2' },
    closing: 'Si no esperabas este correo, no hagas nada.',
    ...over,
  })

describe('composeMail', () => {
  it('says the same in text and in HTML, with the link in both', () => {
    const { text, html, to, kind } = mail()
    expect({ to, kind }).toEqual({ to: 'ana@prueba.example', kind: 'mail' })
    for (const words of ['Marta te invita a Brisa Norte.', 'Si no esperabas este correo']) {
      expect(text).toContain(words)
      expect(html).toContain(words)
    }
    expect(text).toContain('http://localhost:5173/invitacion/7?a=1&b=2')
    expect(html).toContain('href="http://localhost:5173/invitacion/7?a=1&amp;b=2"')
    expect(html).toContain('lang="es"')
  })

  it('shows a name as text even when it brings HTML', () => {
    const { html } = mail({ paragraphs: ['<a href="http://malo.example">Pulsa</a> & "ya"'] })
    expect(html).not.toContain('<a href="http://malo.example"')
    expect(html).toContain('&lt;a href=&quot;http://malo.example&quot;&gt;Pulsa&lt;/a&gt; &amp;')
  })

  it('leaves no subject that whoever gets it would read as another one', () => {
    const { subject } = mail({ subject: 'Oferta =?utf-8?B?SG9sYQ==?= y =?=?' })
    expect(subject).toBe('Oferta = ?utf-8?B?SG9sYQ== ?= y = ?= ?')
  })

  it('leaves as it is a subject that is already composed: somebody has approved it like that', () => {
    for (const subject of [
      'Oferta =?utf-8?B?SG9sYQ==?= y =?=?',
      '  Hola\r\n\u202Eadiós  ',
      `${'a'.repeat(149)} b`,
      `${'a'.repeat(149)}😀`,
      `${'a'.repeat(149)}=?`,
    ]) {
      const once = composeSubject(subject)
      expect(mail({ subject: once }).subject).toBe(once)
      expect(once.isWellFormed()).toBe(true)
    }
  })

  it('keeps the subject in one line: a line break would add headers to the message', () => {
    const { subject } = mail({ subject: 'Hola\r\nBcc: todos@malo.example\u2028\u202Eadiós' })
    expect(subject).toBe('Hola Bcc: todos@malo.example adiós')
    expect(mail({ subject: 'a'.repeat(500) }).subject.length).toBeLessThanOrEqual(150)
  })

  it('leaves nothing in the subject that nobody could see', () => {
    for (const unseen of ['\u034F', '\u3164', '\u1160', '\uFFA0', '\u180B', '\uFE0F', '\u{E0100}'])
      expect(composeSubject(`Oferta${unseen}de aire`)).toBe('Oferta de aire')
    // Nor does taking it away leave something else in its place.
    expect(composeSubject('=\u034F?utf-8?B?SG9sYQ==?\uFE0F=')).not.toContain('=?')
  })
})
