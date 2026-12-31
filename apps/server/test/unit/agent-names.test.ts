import { expect, it } from 'vitest'
import { personCalled } from '../../src/modules/agents/names.ts'

const people = ['Laura Benítez', 'Íñigo de la Peña', 'Ana', 'María del Mar Soto', 'Ai Tanaka']

it.each([
  ['Laura Benítez', 'Laura Benítez'],
  ['BENITEZ', 'Laura Benítez'],
  ['Agente Laura Benítez de ventas', 'Laura Benítez'],
  ['ínigo', 'Íñigo de la Peña'],
  ['ana', 'Ana'],
  // To say that it is a machine does not make it less hers.
  ['Agente Laura', 'Laura Benítez'],
  ['LAURA (IA)', 'Laura Benítez'],
  ['Laura-bot', 'Laura Benítez'],
  ['LauraBot', 'Laura Benítez'],
  ['Laura AI', 'Laura Benítez'],
  ['Robot Laura', 'Laura Benítez'],
  ['Asistente virtual Laura', 'Laura Benítez'],
  ['Laura, agente de ventas', 'Laura Benítez'],
  ['Asistente de Laura Benítez', 'Laura Benítez'],
  ['Agente Benítez', 'Laura Benítez'],
  ['Chatbot Ana', 'Ana'],
  ['Asistente Mar', 'María del Mar Soto'],
  ['Agente Íñigo de la Peña', 'Íñigo de la Peña'],
  ['Ai', 'Ai Tanaka'],
  // Whatever comes behind, it is her who seems to be talking.
  ['Laura de ventas', 'Laura Benítez'],
  ['Laura Ventas', 'Laura Benítez'],
  ['Agente Laura de ventas', 'Laura Benítez'],
  ['María', 'María del Mar Soto'],
  ['Maria de soporte', 'María del Mar Soto'],
  ['Ventas · Laura', 'Laura Benítez'],
  ['Ventas con Laura', 'Laura Benítez'],
  ['Ventas (Ana)', 'Ana'],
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
  'Agente',
  // It works for her, and says so.
  'Asistente de Laura',
  'Ayuda de Ana',
  'Avisos para Laura y su equipo',
  'Asistente virtual (IA)',
  'Analista',
  'Laurel',
  'Botana',
  'Robótica',
  'Benítez y asociados',
  '***',
  '🤖',
])('«%s» is nobody', (name) => {
  expect(personCalled(name, people)).toBeNull()
})

it.each(['Luz', 'Luz Vega', 'Luz de la Torre'])(
  '«Agente de luz» says what it is for, although %s works here',
  (person) => {
    expect(personCalled('Agente de luz', [person])).toBeNull()
    expect(personCalled('Asistente virtual de luz y agua', [person])).toBeNull()
    expect(personCalled('Agente Luz', [person])).toBe(person)
    // A pity, but it can be called something else.
    expect(personCalled('Luz de emergencia', [person])).toBe(person)
  },
)
