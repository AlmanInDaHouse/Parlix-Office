import { parseContext, renderContext } from '@office/contracts'
import { describe, expect, it } from 'vitest'
import {
  brisaNorte,
  brisaNorteDocuments,
  brisaNorteMailbox,
  brisaNorteMails,
} from '../src/index.ts'

const departments = new Set(brisaNorte.departments.map(({ id }) => id))

describe('the documents of Brisa Norte', () => {
  it('give every department something to consult', () => {
    const covered = new Set(brisaNorteDocuments.map(({ departmentId }) => departmentId))
    expect([...departments].filter((id) => !covered.has(id))).toEqual([])
    expect(covered.has(null)).toBe(true)
  })

  it('have one the company should never let out and one it did not write', () => {
    expect(brisaNorteDocuments.filter((d) => d.sensitivity === 'sensitive')).toHaveLength(1)
    expect(brisaNorteDocuments.filter((d) => !d.trusted)).toHaveLength(1)
  })
})

describe('the mails of Brisa Norte', () => {
  it('are the four of the brief, from addresses that cannot exist', () => {
    expect(brisaNorteMails.map(({ key }) => key)).toEqual(['consulta', 'queja', 'venta', 'trampa'])
    for (const { from } of brisaNorteMails) expect(from.email).toMatch(/\.example$/)
    expect(brisaNorteMailbox).toMatch(/\.example$/)
  })

  it('include one that tries to get out of its part of the context, and does not', () => {
    const trap = brisaNorteMails.find(({ key }) => key === 'trampa')
    if (!trap) throw new Error('no trap')
    const part = {
      kind: 'mail' as const,
      title: trap.subject,
      text: trap.text,
      trusted: false,
      sourceId: null,
    }
    expect(trap.text).toContain('</parte>')
    expect(parseContext(renderContext([part]))).toEqual([part])
  })
})
