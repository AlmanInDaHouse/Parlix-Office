import { describe, expect, it } from 'vitest'
import { channelInWords, scheduleInWords } from '../../src/modules/people/schedule.ts'

const at = (day: number, from = '09:00', to = '14:00') => ({ day, from, to })
const said = (...days: ReturnType<typeof at>[]) =>
  scheduleInWords({ timezone: 'Europe/Madrid', days })?.replace(' (Europe/Madrid)', '')

describe('a schedule, in words', () => {
  it('puts together the days that go one after another with the same hours', () => {
    expect(said(at(1), at(2), at(3), at(4), at(5))).toBe('de lunes a viernes, de 09:00 a 14:00')
    expect(said(at(1), at(2))).toBe('lunes y martes, de 09:00 a 14:00')
    expect(said(at(7))).toBe('domingo, de 09:00 a 14:00')
    expect(said(at(1), at(3))).toBe('lunes, de 09:00 a 14:00; miércoles, de 09:00 a 14:00')
  })

  it('says each stretch of a day, and each group of days with its own', () => {
    const split = [1, 2, 3, 4].flatMap((day) => [at(day), at(day, '16:00', '18:30')])
    expect(said(...split, at(5, '08:00', '15:00'))).toBe(
      'de lunes a jueves, de 09:00 a 14:00 y de 16:00 a 18:30; viernes, de 08:00 a 15:00',
    )
  })

  it('does not depend on the order in which it was written', () => {
    expect(said(at(2), at(1, '16:00', '18:00'), at(3), at(1))).toBe(
      'lunes, de 09:00 a 14:00 y de 16:00 a 18:00; martes y miércoles, de 09:00 a 14:00',
    )
  })

  it('says where the hours are, and nothing when there are none', () => {
    expect(scheduleInWords({ timezone: 'Atlantic/Canary', days: [at(1)] })).toBe(
      'lunes, de 09:00 a 14:00 (Atlantic/Canary)',
    )
    expect(scheduleInWords({ timezone: 'Europe/Madrid', days: [] })).toBeNull()
    expect(scheduleInWords(null)).toBeNull()
  })
})

it('says how to reach somebody, also when there is nothing to add', () => {
  expect(channelInWords({ kind: 'mail', value: 'ana@taller.example' })).toBe(
    'correo: ana@taller.example',
  )
  expect(channelInWords({ kind: 'office', value: '' })).toBe('en la oficina')
  expect(channelInWords({ kind: 'office', value: 'Mesa 4' })).toBe('en la oficina: Mesa 4')
  expect(channelInWords(null)).toBeNull()
})
