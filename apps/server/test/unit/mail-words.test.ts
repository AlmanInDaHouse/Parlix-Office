import { describe, expect, it } from 'vitest'
import { htmlToText } from '../../src/modules/comms/html.ts'
import { answeredBy, messageIdFrom } from '../../src/modules/comms/words.ts'

// What is made of a mail before anybody reads it (spec 302). All of it is written by whoever wants to do harm.

describe('a page', () => {
  it.each([
    ['its lines', '<p>Hola:</p><p>Son<br>dos</p>', 'Hola:\n\nSon\ndos'],
    ['its lists', '<ul><li>Sala</li><li>Despacho</li></ul>', '- Sala\n- Despacho'],
    [
      'its letters',
      'Ma&ntilde;ana &euro;&nbsp;5 &lt;ya&gt; &#225; &#x1F600;',
      'Mañana € 5 <ya> á 😀',
    ],
    ['a sign that opens nothing', 'de 3 < 5 y a<b', 'de 3 < 5 y a<b'],
    ['an apostrophe that closes nothing', "<p class=x d'accord>Hola</p>", 'Hola'],
  ])('says %s', (_what, html, text) => {
    expect(htmlToText(html)).toBe(text)
  })

  it.each([
    ['where a link goes', '<a href="https://trampa.example/x">aquí</a>', 'aquí'],
    [
      'an image, nor what it is called',
      '<img src="https://espia.example/a" alt="foto">Hola',
      'Hola',
    ],
    ['a script', '<script>if (a < b) { "</p>" }</script>Hola', 'Hola'],
    ['a comment', 'Ho<!-- <p>nada</p> -->la', 'Hola'],
    ['a style', '<style>p { color: red }</style>Hola', 'Hola'],
    ['the head', '<head><title>T</title><body>Hola', 'Hola'],
    ['half a letter', 'Ho&#xD800;la&#0;', 'Hola'],
  ])('does not say %s', (_what, html, text) => {
    expect(htmlToText(html)).toBe(text)
  })

  it.each([
    ['tags that open', '<'.repeat(1_000_000)],
    ['tags that never close', '<p '.repeat(300_000)],
    ['comments that never close', '<!--'.repeat(300_000)],
    ['quotes that never close', `<p a="${'x" a="'.repeat(200_000)}`],
    ['spaces', `a${' '.repeat(1_000_000)}b`],
    ['entities', '&amp'.repeat(300_000)],
    ['lines', '<br>'.repeat(300_000)],
  ])('made of %s keeps nobody waiting', (_what, html) => {
    // In time of the processor: by the clock, whatever else this computer is doing would count as well.
    const before = process.threadCpuUsage()
    htmlToText(html)
    const { user, system } = process.threadCpuUsage(before)
    expect((user + system) / 1000).toBeLessThan(2000)
  })
})

describe('the id of a mail', () => {
  it('goes without its signs, and one that cannot go back in a header is known by another one', () => {
    expect(messageIdFrom(' <a.b@cliente.example> ')).toBe('a.b@cliente.example')
    expect(messageIdFrom('<>')).toBeNull()
    expect(messageIdFrom(' ')).toBeNull()
    for (const odd of ['a\r\nBcc: x@y.example', 'a b@c', 'ñ@c', 'a> <b@c', 'x'.repeat(5000)]) {
      const id = messageIdFrom(`<${odd}>`)
      expect(id).toMatch(/^[0-9a-f]{64}$/)
      // And always by the same.
      expect(messageIdFrom(`<${odd}>`)).toBe(id)
    }
  })

  it('that it answers are told from the nearest to the furthest, and not without an end', () => {
    const headers = new Map([
      ['in-reply-to', ['<tres@x>']],
      ['references', ['<uno@x> <dos@x>\r\n <tres@x>']],
    ])
    expect(answeredBy(headers)).toEqual(['tres@x', 'dos@x', 'uno@x'])
    expect(answeredBy(new Map())).toEqual([])
    const many = Array.from({ length: 10_000 }, (_, index) => `<${index}@x>`).join(' ')
    const all = answeredBy(new Map([['references', [many]]]))
    expect(all).toHaveLength(50)
    expect(all[0]).toBe('9999@x')
  })
})
