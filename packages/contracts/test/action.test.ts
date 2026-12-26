import { describe, expect, it } from 'vitest'
import { canonicalActionContent } from '../src/index.ts'

const mail = { tool: 'mail.send', effect: 'external' as const }

describe('canonicalActionContent', () => {
  it('does not depend on the order of the keys', () => {
    const a = canonicalActionContent({ ...mail, args: { to: ['a@x.es'], body: { b: 1, a: 2 } } })
    const b = canonicalActionContent({ ...mail, args: { body: { a: 2, b: 1 }, to: ['a@x.es'] } })
    expect(a).toBe(b)
  })

  it('changes with any change in the content, even one space', () => {
    const a = canonicalActionContent({ ...mail, args: { body: 'Hola' } })
    const b = canonicalActionContent({ ...mail, args: { body: 'Hola ' } })
    expect(a).not.toBe(b)
  })

  it('keeps the order of lists, which does matter', () => {
    const a = canonicalActionContent({ ...mail, args: { to: ['a', 'b'] } })
    const b = canonicalActionContent({ ...mail, args: { to: ['b', 'a'] } })
    expect(a).not.toBe(b)
  })
})
