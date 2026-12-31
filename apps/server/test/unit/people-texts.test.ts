import { describe, expect, it } from 'vitest'
import { labelOf, tidied } from '../../src/modules/people/texts.ts'

describe('what a record is called where it stays for ever', () => {
  it('is its name', () => {
    expect(labelOf('Laura Benítez')).toBe('Laura Benítez')
    expect(labelOf('José M.ª Ruiz')).toBe('José M.ª Ruiz')
  })

  it('stops before what the filter warns about, whoever has accepted it for the record', () => {
    expect(labelOf('Laura Benítez (de baja)')).toBe('Laura Benítez')
    expect(labelOf('Laura, embarazada, con ansiedad')).toBe('Laura')
    expect(labelOf('Depresión')).toBe('Una persona')
  })

  it('stops before the first one, also when there are several of the same kind', () => {
    expect(labelOf('Ana Ruiz (diabética, enferma)')).toBe('Ana Ruiz')
    expect(labelOf('Laura Benítez (depresión, enferma)')).toBe('Laura Benítez')
    expect(labelOf('Casos de ansiedad y enfermedades')).toBe('Casos de')
  })

  it('leaves nothing that the filter only sees once the rest is gone', () => {
    expect(labelOf('Ana Ruiz de baja enferma')).toBe('Ana Ruiz')
  })

  it('does not stop inside a word that only looks like it', () => {
    expect(labelOf('Eva Javagos, vago')).toBe('Eva Javagos')
  })
})

describe('what is written about somebody', () => {
  it('goes in one line, with nothing that its owner could not see', () => {
    expect(tidied('  Cierra\n\tventas  ')).toBe('Cierra ventas')
    expect(tidied('Cierra\u200b \u{e0049}ventas\u202e')).toBe('Cierra ventas')
    expect(tidied('Jose\u0301')).toBe('José')
    expect(tidied('\u200b\n')).toBe('')
  })
})
