import type { TaskCard } from '@office/contracts/api'
import { describe, expect, it } from 'vitest'
import { hasSay, mayAnswer, mayGiveMore, waitsForMe } from '../../src/work/say.ts'
import { storyOf } from '../../src/work/story.ts'
import { reasonOf, whatNow } from '../../src/work/words.ts'
import { session } from '../brisa-norte.tsx'
import {
  ALL,
  as,
  card,
  detail,
  MARKETING,
  MARTA,
  ORCHESTRATOR,
  question,
  SOMEBODY,
  step,
} from './tasks.ts'

const calm = { daughters: [], haltedIds: [] }

describe('what is going on with a task, in one sentence', () => {
  it('before anybody reads it', () => {
    const queued = detail({ task: { status: 'queued', assignee: null } })
    expect(whatNow(queued, calm)).toBe('El orquestador todavía no la ha leído.')
    expect(
      whatNow(queued, { ...calm, haltedIds: [ORCHESTRATOR.id], orchestratorId: ORCHESTRATOR.id }),
    ).toBe(
      'El orquestador está parado por una persona. La leerá cuando lo vuelvan a poner en marcha.',
    )
  })

  it('while somebody is at it, or about to be', () => {
    const at = (status: 'started' | 'waiting') =>
      detail({ task: { assignee: MARKETING }, steps: [step({ status })] })
    expect(whatNow(at('started'), calm)).toBe('Agente de marketing está con «Preparar la oferta».')
    expect(whatNow(at('waiting'), calm)).toBe(
      'Ahora le toca a Agente de marketing: «Preparar la oferta».',
    )
  })

  it('says so when whoever has it has been stopped by a person, and does not pretend that it goes on', () => {
    const open = detail({ task: { assignee: MARKETING }, steps: [step({ status: 'started' })] })
    expect(whatNow(open, { ...calm, haltedIds: [MARKETING.id] })).toBe(
      'La tiene Agente de marketing, parado por una persona. No sigue hasta que lo vuelvan a poner en marcha.',
    )
  })

  it.each([
    ['stuck', 'Espera a «Mirar los equipos», que se ha atascado.'],
    ['budget_stopped', 'Espera a «Mirar los equipos», que se ha parado por dinero.'],
    ['waiting_person', 'Espera a «Mirar los equipos», que tiene una pregunta sin contestar.'],
    ['working', 'Espera a que acabe «Mirar los equipos».'],
  ] as const)(
    'a mother whose daughter is %s says it: on its own it only says that it goes on',
    (status, text) => {
      const daughters = [card({ id: 't-2', title: 'Mirar los equipos', status })]
      expect(whatNow(detail({ steps: [step()] }), { ...calm, daughters })).toBe(text)
    },
  )

  it('of one that has ended, nothing: how it ended is already said', () => {
    for (const status of ['done', 'failed', 'cancelled'] as const)
      expect(
        whatNow(detail({ task: { status, closedAt: '2027-01-01T09:01:00Z' } }), calm),
      ).toBeNull()
  })

  it('gives the reason of one that has stopped, in the words of the step that was left', () => {
    const why = 'Esta tarea ha llegado a su tope: 0,25 $'
    const stopped = detail({
      task: { status: 'budget_stopped' },
      steps: [step({ summary: 'Hecho.' }), step({ status: 'waiting', summary: why })],
    })
    expect(reasonOf(stopped)).toBe(why)
    expect(reasonOf(detail({ task: { status: 'stuck' }, steps: [step()] }))).toBeNull()
  })
})

describe('the story of a task', () => {
  const at = (minute: number) => `2027-01-01T09:${String(minute).padStart(2, '0')}:00Z`
  const answered = question({
    status: 'answered',
    askedAt: null,
    options: [],
    answer: { optionId: 'r-1', label: 'Cierre de ventas', text: null, by: MARTA, at: at(30) },
  })

  it('has each answer where it was given, between what was done before and after', () => {
    const before = step({ id: 'before', startedAt: at(1) })
    const after = step({ id: 'after', startedAt: at(31) })
    expect(storyOf({ steps: [before, after], questions: [answered] }).map(({ id }) => id)).toEqual([
      'before',
      'q-1',
      'after',
    ])
  })

  it('leaves out what is still being asked: that goes above everything', () => {
    expect(storyOf({ steps: [], questions: [question()] })).toEqual([])
  })

  it('keeps the steps in their order although one of a person has no hour', () => {
    const ofPerson = step({
      id: 'hers',
      by: { type: 'person', id: 'p-1', label: 'Laura' },
      startedAt: null,
    })
    const last = step({ id: 'last', startedAt: at(40) })
    expect(
      storyOf({
        steps: [step({ id: 'first', startedAt: at(1) }), ofPerson, last],
        questions: [answered],
      }).map(({ id }) => id),
    ).toEqual(['first', 'hers', 'q-1', 'last'])
  })
})

describe('who can do what', () => {
  const owner = { ...session, grants: ALL }
  const sales = 'd-sales'
  const reader = as([{ permission: 'work.read', departmentIds: [sales] }])
  const theirs = card({ requestedBy: SOMEBODY })

  it('whoever can ask for work can cancel it and go on with it, and so can whoever asked for it', () => {
    expect(hasSay({ ...session, grants: ALL }, theirs, null)).toBe(true)
    expect(hasSay(reader, theirs, null)).toBe(false)
    expect(hasSay(reader, card({ requestedBy: MARTA }), null)).toBe(true)
    // What comes out of a task is also of whoever asked for that one.
    expect(hasSay(reader, card({ requestedBy: MARKETING }), card({ requestedBy: MARTA }))).toBe(
      true,
    )
  })

  it('whoever asked for it only answers about what they know, and not about whose it is', () => {
    const own = card({ requestedBy: MARTA })
    expect(mayAnswer(reader, question({ about: 'information' }), own, null)).toBe(true)
    expect(mayAnswer(reader, question({ about: 'responsibility' }), own, null)).toBe(false)
    expect(mayAnswer(reader, question({ about: 'information' }), theirs, null)).toBe(false)
    expect(mayAnswer(owner, question(), theirs, null)).toBe(true)
  })

  it('more money needs the budget of every department that it has gone through', () => {
    const manager = as([{ permission: 'budget.edit', departmentIds: [sales] }])
    expect(mayGiveMore(manager, [sales])).toBe(true)
    expect(mayGiveMore(manager, [sales, 'd-it'])).toBe(false)
    expect(mayGiveMore(manager, [])).toBe(false)
    expect(mayGiveMore(owner, [])).toBe(true)
  })

  it('the red pencil is only for what waits for whoever is looking', () => {
    const states: TaskCard['status'][] = ['waiting_person', 'stuck', 'budget_stopped']
    for (const status of states) {
      expect(waitsForMe(owner, card({ status }))).toBe(true)
      expect(waitsForMe(reader, card({ status, requestedBy: SOMEBODY }))).toBe(false)
    }
    // Nobody can approve anything here yet, and what goes on waits for nobody.
    for (const status of ['waiting_approval', 'working', 'queued', 'done'] as const)
      expect(waitsForMe(owner, card({ status }))).toBe(false)
    // Without a say in the budget, what has run out of money is for somebody else.
    const asks = as([{ permission: 'tasks.request', departmentIds: null }])
    expect(waitsForMe(asks, card({ status: 'budget_stopped' }))).toBe(false)
    expect(waitsForMe(asks, card({ status: 'stuck' }))).toBe(true)
  })
})
