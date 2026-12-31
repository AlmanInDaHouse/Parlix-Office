import { describe, expect, it } from 'vitest'
import { area, day, meters, since, size } from '../../src/format.ts'

describe('measures, written as in a plan', () => {
  it.each([
    [22, 15, '22 × 15 m'],
    [22.5, 15, '22,50 × 15 m'],
    [1.6, 0.8, '1,60 × 0,80 m'],
    [4.625, 3.25, '4,63 × 3,25 m'],
  ])('%s by %s', (width, depth, text) => {
    expect(size(width, depth)).toBe(text)
  })

  it('also when there is only one', () => {
    expect([meters(0.74), meters(3), area(12.25), area(68)]).toEqual([
      '0,74 m',
      '3 m',
      '12,25 m²',
      '68 m²',
    ])
  })
})

describe('dates', () => {
  it('say the day of whoever is looking, with the month in letters', () => {
    expect(day(new Date(2026, 11, 7, 18, 40).toISOString())).toBe('7 dic 2026')
  })

  it.each([
    ['today, only the hour', [2026, 11, 7, 9, 5], 'las 9:05'],
    ['with the grammar of one o’clock', [2026, 11, 7, 1, 30], 'la 1:30'],
    ['another day, which one', [2026, 11, 6, 18, 40], 'el 6 dic a las 18:40'],
    ['another year, also which one', [2025, 11, 31, 18, 40], 'el 31 dic 2025 a las 18:40'],
  ] as const)('say since when: %s', (_what, [year, month, date, hour, minute], text) => {
    const now = new Date(2026, 11, 7, 18, 45).getTime()
    expect(since(new Date(year, month, date, hour, minute).toISOString(), now)).toBe(text)
  })
})
