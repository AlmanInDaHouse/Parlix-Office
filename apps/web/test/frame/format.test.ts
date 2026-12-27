import { describe, expect, it } from 'vitest'
import { day, size } from '../../src/format.ts'

describe('measures, written as in a plan', () => {
  it.each([
    [22, 15, '22 × 15 m'],
    [22.5, 15, '22,5 × 15 m'],
    [4.625, 3.25, '4,63 × 3,25 m'],
  ])('%s by %s', (width, depth, text) => {
    expect(size(width, depth)).toBe(text)
  })
})

describe('dates', () => {
  it('say the day of whoever is looking, with the month in letters', () => {
    expect(day(new Date(2026, 11, 7, 18, 40).toISOString())).toBe('7 dic 2026')
  })
})
