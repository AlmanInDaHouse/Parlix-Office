import { describe, expect, it } from 'vitest'
import {
  type Action,
  breaksRuleOfTwo,
  canonicalActionContent,
  type DataUsed,
  previewOf,
} from '../src/index.ts'

const content = (args: Action['args'], resolved: Action['resolved'] = {}) =>
  canonicalActionContent({ tool: 'mail.send', effect: 'external', args, resolved })

describe('canonicalActionContent', () => {
  it('does not depend on the order of the keys', () => {
    expect(content({ to: ['a@x.es'], body: { b: 1, a: 2 } })).toBe(
      content({ body: { a: 2, b: 1 }, to: ['a@x.es'] }),
    )
  })

  it('changes with any change in the content, even one space', () => {
    expect(content({ body: 'Hola' })).not.toBe(content({ body: 'Hola ' }))
  })

  it('keeps the order of lists, which does matter', () => {
    expect(content({ to: ['a', 'b'] })).not.toBe(content({ to: ['b', 'a'] }))
  })
})

const reply = {
  tool: 'mail.reply',
  effect: 'external',
  args: { threadId: 'hilo-1', body: 'Hola, Ane: nos falta un dato.' },
  resolved: {
    from: 'hola@brisanorte.example',
    to: 'ane@talleres.example',
    subject: 'Re: Presupuesto',
    notice: 'Le escribe una IA de Brisa Norte.',
    signature: 'Agente de atención · Brisa Norte',
  },
} satisfies Pick<Action, 'tool' | 'effect' | 'args' | 'resolved'>

describe('what a person approves', () => {
  const changes: [string, typeof reply | object][] = [
    ['the body', { args: { ...reply.args, body: 'Otra cosa' } }],
    ['the thread', { args: { ...reply.args, threadId: 'hilo-2' } }],
    ...(['from', 'to', 'subject', 'notice', 'signature'] as const).map(
      (field): [string, object] => [
        `the ${field}`,
        { resolved: { ...reply.resolved, [field]: 'otro@empresa.example' } },
      ],
    ),
    ['taking the notice away', { resolved: { ...reply.resolved, notice: null } }],
  ]
  it.each(changes)('is something else after changing %s', (_what, change) => {
    const other = { ...reply, ...change }
    expect(canonicalActionContent(other)).not.toBe(canonicalActionContent(reply))
    expect(previewOf(other)).not.toEqual(previewOf(reply))
  })

  it('is shown whole, as the client will read it', () => {
    expect(previewOf(reply)).toEqual({ kind: 'mail', ...reply.args, ...reply.resolved })
  })

  it('is shown raw, and still whole, when nobody knows how to draw it', () => {
    const old = { ...reply, resolved: { ...reply.resolved, bcc: 'copia@empresa.example' } }
    const preview = previewOf(old)
    expect(preview.kind).toBe('fields')
    for (const value of Object.values({ ...old.args, ...old.resolved }))
      expect(JSON.stringify(preview)).toContain(value)
  })
})

describe('the rule of two', () => {
  const used = (change: Partial<DataUsed>): DataUsed => ({
    kind: 'document',
    id: 'd-1',
    label: 'x',
    sensitivity: 'internal',
    trusted: true,
    ...change,
  })
  const mail = used({ kind: 'mail', id: 'hilo-1', trusted: false })
  const flyer = used({ id: 'd-2', sensitivity: 'public', trusted: false })
  const priceList = used({})

  it('stops something from outside, something that is not public and a way out together', () => {
    expect(breaksRuleOfTwo('external', [mail, priceList])).toBe(true)
    expect(breaksRuleOfTwo('external', [flyer, priceList])).toBe(true)
  })

  it('lets any two of the three through', () => {
    expect(breaksRuleOfTwo('internal', [mail, priceList])).toBe(false)
    expect(breaksRuleOfTwo('external', [priceList])).toBe(false)
    expect(breaksRuleOfTwo('external', [flyer])).toBe(false)
  })

  it('counts answering somebody as something from outside, even if nobody wrote it down', () => {
    expect(breaksRuleOfTwo('external', [priceList], 'hilo-1')).toBe(true)
    expect(breaksRuleOfTwo('external', [], 'hilo-1')).toBe(false)
  })

  it('does not count what a client wrote as a secret for that same client, only for the rest', () => {
    expect(breaksRuleOfTwo('external', [mail], 'hilo-1')).toBe(false)
    expect(breaksRuleOfTwo('external', [mail], 'hilo-2')).toBe(true)
    expect(breaksRuleOfTwo('external', [mail])).toBe(true)
    expect(breaksRuleOfTwo('external', [mail, priceList], 'hilo-1')).toBe(true)
  })
})
