import { expect, it } from 'vitest'
import { personCalled } from '../../src/modules/agents/names.ts'

const people = ['Laura Benítez', 'Íñigo de la Peña', 'Ana']

it.each([
  ['Laura Benítez', 'Laura Benítez'],
  ['BENITEZ', 'Laura Benítez'],
  ['Agente Laura Benítez de ventas', 'Laura Benítez'],
  ['ínigo', 'Íñigo de la Peña'],
  ['ana', 'Ana'],
])('«%s» is what somebody who works here is called: %s', (name, person) => {
  expect(personCalled(name, people)).toBe(person)
})

it('it does not matter how that person wrote it, nor what came along when it was pasted', () => {
  const pasted = 'Lau\u200bra Beni\u0301tez'
  expect(personCalled('Laura Benítez', [pasted])).toBe(pasted)
  expect(personCalled('laura', [pasted])).toBe(pasted)
})

it.each([
  'Agente de ventas',
  'Analista',
  'Agente Ana',
  'Laurel',
  'Benítez y asociados',
  '***',
  '🤖',
])('«%s» is nobody', (name) => {
  expect(personCalled(name, people)).toBeNull()
})
