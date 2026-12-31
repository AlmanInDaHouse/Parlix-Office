import type { OrchestratorPlan } from '@office/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { OrgContext } from '../../src/http/context.ts'
import { listAgentsLive, readContext } from '../../src/modules/agents/index.ts'
import { personResponsibility } from '../../src/modules/people/tables.ts'
import { answerQuestion } from '../../src/modules/work/index.ts'
import { openTaskBench, plans, plansFor, type TaskBench, textsOf } from './task-bench.ts'
import { agentCalled, dutyCalled, orchestrator, personIn, stepsOf } from './work.ts'

// The plan of the orchestrator, what it asks and what people answer, which rules over the model (spec 203).

let bench: TaskBench
beforeAll(async () => {
  bench = await openTaskBench()
})
afterEach(() => bench.model(() => undefined))
afterAll(() => bench?.close())

const DOUBT = 'Mira lo de siempre.'
const [accounts, closing, devices, bills] = [
  agentCalled('Agente de administración'),
  dutyCalled('Cierre de ventas'),
  dutyCalled('Equipos y red'),
  dutyCalled('Facturas y cobros'),
]
const SYSTEMS = 'Ciberseguridad e IT'
const asks = (about: 'responsibility' | 'information', text: string, suggestions: string[] = []) =>
  plans({ decision: 'ask', question: { about, text, suggestions } })
const closes = (closeReason: string) => plans({ decision: 'close', closeReason })
const failure = (work: Promise<unknown>) =>
  work.then(
    () => 'ok',
    (error: { code?: string }) => error.code ?? String(error),
  )
/** Asks for something that is not clear, and waits for the question. */
async function doubt(options?: { by?: OrgContext }) {
  const taskId = await bench.ask(DOUBT, options)
  const { questions } = await bench.until(taskId, 'waiting_person')
  const pending = questions.find(({ status }) => status === 'pending')
  if (!pending) throw new Error('No pregunta nada')
  return { taskId, question: pending }
}
const outcomesOf = async (taskId: string) =>
  (await stepsOf(bench.test.database, bench.orgId, taskId))
    .filter(({ kind }) => kind === 'plan')
    .map(({ outcome }) => outcome as OrchestratorPlan)

describe('a plan with somebody who was not on the list', () => {
  const invented = crypto.randomUUID()

  it('is asked for once more, saying what was wrong', async () => {
    bench.model(({ kind, parts }) => {
      if (kind !== 'plan') return undefined
      const isTold = parts.some(({ title }) => title === 'Tu plan no valía')
      return plansFor(isTold ? accounts.id : invented)
    })
    const taskId = await bench.ask('Mira la factura.')
    await bench.until(taskId, 'done')
    const [first, second, ...others] = bench.turnsOf(taskId, 'plan')
    expect(others).toEqual([])
    expect(second?.parts).toHaveLength((first?.parts.length ?? 0) + 1)
    // And it stays on record with the rest of what it was given.
    const [plan] = await stepsOf(bench.test.database, bench.orgId, taskId)
    const context = await bench.inCompany((tx) => readContext(tx, plan?.id ?? ''))
    expect(context?.pieces.map(({ part }) => part.title)).toContain('Tu plan no valía')
  })

  it.each([
    ['an agent', () => plansFor(invented)],
    ['the orchestrator itself', () => plansFor(orchestrator.id)],
    ['a responsibility', () => plans({ handoffTo: invented })],
    [
      'the right agent and a responsibility that is not',
      () =>
        plans({
          steps: [{ agentId: accounts.id, title: 'Mirar', instruction: 'Mira la factura.' }],
          handoffTo: invented,
        }),
    ],
  ])('when it insists on %s, a person is asked and nobody begins', async (_, plan) => {
    bench.model(({ kind }) => (kind === 'plan' ? plan() : undefined))
    const taskId = await bench.ask('Mira la factura.')
    const { questions } = await bench.until(taskId, 'waiting_person')
    expect(questions).toMatchObject([{ about: 'responsibility', status: 'pending' }])
    expect(bench.turnsOf(taskId, 'plan')).toHaveLength(2)
    expect(await bench.kindsOf(taskId)).toEqual(['plan done'])

    // Whatever it goes on insisting on, what the person says is enough to end it.
    await answerQuestion(bench.marta, questions[0]?.id ?? '', { optionId: devices.id, text: null })
    const { result } = await bench.until(taskId, 'done')
    expect(result).toContain('Omar Haddad')
    expect(await bench.kindsOf(taskId)).toEqual(['plan done', 'plan done', 'close done'])
  })
})

it('when nobody is clearly in charge it asks, and the list to choose from is made by code', async () => {
  const { taskId, question } = await doubt()
  expect(question).toMatchObject({ taskId, agentId: orchestrator.id, about: 'responsibility' })
  expect(question.options).toHaveLength(8)
  expect(question.options).toContainEqual({
    id: devices.id,
    label: devices.name,
    detail: expect.stringContaining(SYSTEMS),
  })
  // Nothing about who has each one: it is not about people.
  expect(JSON.stringify(question.options)).not.toContain('Omar')
  const live = await bench.inCompany(listAgentsLive)
  expect(live.find(({ agentId }) => agentId === orchestrator.id)).toMatchObject({
    state: 'waiting_person',
    place: { kind: 'desk' },
    since: null,
    taskId,
  })

  const answered = await answerQuestion(bench.marta, question.id, {
    optionId: devices.id,
    text: 'Y con prisa.',
  })
  expect(answered).toMatchObject({
    status: 'answered',
    answer: { optionId: devices.id, label: devices.name, text: 'Y con prisa.' },
  })
  const { result } = await bench.until(taskId, 'done')
  const [, again] = bench.turnsOf(taskId, 'plan')
  expect(again && textsOf(again, 'answer')).toEqual([`${devices.name}\nY con prisa.`])
  // There is no card yet, and it says so instead of pretending.
  expect(result).toContain('Omar Haddad')
  expect(result).toContain('Equipos y red')
  expect(result).toContain('todavía')
})

describe('what a person chooses', () => {
  it.each([
    ['asks the same again', () => asks('responsibility', '¿Seguro?')],
    ['closes it', () => closes('No hay nada que hacer.')],
    ['chooses another one', () => plans({ handoffTo: closing.id })],
    ['chooses none', () => plansFor(accounts.id)],
    ['makes up somebody', () => plansFor(crypto.randomUUID())],
  ])('goes, even if the model %s', async (_, stubborn) => {
    bench.model(({ kind, parts }) => {
      if (kind !== 'plan') return undefined
      return parts.some((part) => part.kind === 'answer')
        ? stubborn()
        : asks('responsibility', '¿De quién es?')
    })
    const { taskId, question } = await doubt()
    await answerQuestion(bench.marta, question.id, { optionId: devices.id, text: null })
    const { result, questions } = await bench.until(taskId, 'done')
    expect(questions).toHaveLength(1)
    expect((await outcomesOf(taskId)).at(-1)).toMatchObject({
      decision: 'work',
      handoffTo: devices.id,
    })
    expect(result).toContain('Omar Haddad')
    expect(result).not.toContain('Laura')
  })

  it('is one of the list, and only once', async () => {
    const { taskId, question } = await doubt()
    const answer = (optionId: string | null, text: string | null = null) =>
      failure(answerQuestion(bench.marta, question.id, { optionId, text }))
    expect(await answer(crypto.randomUUID())).toBe('invalid')
    expect(await answer(null, 'Para Omar')).toBe('invalid')
    const both = await Promise.all([answer(devices.id), answer(bills.id)])
    expect(both.toSorted()).toEqual(['conflict', 'ok'])
    await bench.until(taskId, 'done')
    expect(await answer(devices.id)).toBe('conflict')
  })
})

it('says who would get it when nobody or several have it, and leaves nobody out', async () => {
  const marta = bench.marta.session.personId ?? ''
  const ofBills = eq(personResponsibility.responsibilityId, bills.id)
  bench.model(({ kind }) => (kind === 'plan' ? plans({ handoffTo: bills.id }) : undefined))
  const resultOf = async () =>
    (await bench.until(await bench.ask('Mira la factura.'), 'done')).result
  await bench.inCompany((tx) =>
    tx.insert(personResponsibility).values({ personId: marta, responsibilityId: bills.id }),
  )
  expect(await resultOf()).toMatch(/Iván Peralta.*Marta Quiroga/)
  await bench.inCompany((tx) => tx.delete(personResponsibility).where(ofBills))
  expect(await resultOf()).toContain('Nadie tiene declarada')
})

describe('a piece of information that is missing', () => {
  const MISSING = '¿De qué mes es la factura?'
  const asksForIt = () =>
    bench.model(({ kind, parts }) => {
      if (kind !== 'plan') return undefined
      return parts.some((part) => part.kind === 'answer')
        ? closes('Ya se sabe.')
        : asks('information', MISSING, ['Marzo', 'Abril'])
    })

  it('is asked for, with suggestions, and what is answered goes to the next plan', async () => {
    asksForIt()
    const { taskId, question } = await doubt()
    expect(question).toMatchObject({ about: 'information', text: MISSING })
    expect(question.options.map(({ label }) => label)).toEqual(['Marzo', 'Abril'])
    const [march] = question.options
    await answerQuestion(bench.marta, question.id, { optionId: march?.id ?? '', text: null })
    const { result, questions } = await bench.until(taskId, 'done')
    expect(questions).toMatchObject([{ answer: { label: 'Marzo', text: null } }])
    const [, again] = bench.turnsOf(taskId, 'plan')
    expect(again && textsOf(again, 'answer')).toEqual(['Marzo'])
    expect(again && textsOf(again, 'question')).toEqual([MISSING])
    expect(result).toBe('Ya se sabe.')
  })

  it('can also be told by whoever asked for the task, and nobody else without permission', async () => {
    asksForIt()
    const before = personIn(bench.test.database, 'Nuria Campos', 'manager')
    const { question, taskId } = await doubt({ by: before })
    // Since then, she does not run any department.
    const nuria = personIn(bench.test.database, 'Nuria Campos', 'employee', {
      userId: before.session.user.id,
    })
    const pablo = personIn(bench.test.database, 'Pablo Ortega', 'employee')
    const answer = { optionId: null, text: 'De marzo.' }
    expect(await failure(answerQuestion(pablo, question.id, answer))).toBe('not_found')
    // She can read it all, but did not ask for this.
    const irene = personIn(bench.test.database, 'Irene Vidal', 'auditor')
    expect(await failure(answerQuestion(irene, question.id, answer))).toBe('forbidden')
    expect(await failure(answerQuestion(nuria, question.id, answer))).toBe('ok')
    await bench.until(taskId, 'done')
  })
})

describe('who can say of what responsibility it is', () => {
  it('is whoever may ask for tasks and can read this one', async () => {
    const before = personIn(bench.test.database, 'Nuria Campos', 'manager')
    const { question, taskId } = await doubt({ by: before })
    const nuria = personIn(bench.test.database, 'Nuria Campos', 'employee', {
      userId: before.session.user.id,
    })
    const omar = personIn(bench.test.database, 'Omar Haddad', 'manager', {
      manages: [devices.departmentId],
    })
    const irene = personIn(bench.test.database, 'Irene Vidal', 'auditor')
    const answer = { optionId: devices.id, text: null }
    // She asked for it, but she may not decide whose it is any more.
    expect(await failure(answerQuestion(nuria, question.id, answer))).toBe('forbidden')
    // He may ask for tasks, but cannot read it: for him it does not exist.
    expect(await failure(answerQuestion(omar, question.id, answer))).toBe('not_found')
    // She can read it all, and does nothing.
    expect(await failure(answerQuestion(irene, question.id, answer))).toBe('forbidden')
    expect(await failure(answerQuestion(before, question.id, answer))).toBe('ok')
    await bench.until(taskId, 'done')
  })
})

it('does not go round for ever: after eight plans it stops', async () => {
  bench.model(({ kind }) => (kind === 'plan' ? asks('information', '¿Y ahora?') : undefined))
  const taskId = await bench.ask(DOUBT)
  for (let time = 1; time <= 8; time++) {
    await expect
      .poll(async () => (await bench.read(taskId)).questions.at(-1)?.status)
      .toBe('pending')
    const { questions } = await bench.read(taskId)
    expect(questions).toHaveLength(time)
    await answerQuestion(bench.marta, questions.at(-1)?.id ?? '', { optionId: null, text: 'Eso.' })
  }
  const { result } = await bench.until(taskId, 'failed')
  expect(bench.turnsOf(taskId, 'plan')).toHaveLength(8)
  expect(result).toContain('8')
})

it('the work of an agent is an order of the orchestrator, with the data it comes from', async () => {
  const taskId = await bench.ask('Mira qué vencimiento tiene la factura.')
  await bench.until(taskId, 'done')
  const [work] = bench.turnsOf(taskId, 'work')
  expect(work?.parts.find(({ kind }) => kind === 'task')).toMatchObject({
    title: 'Mirar la factura',
    trusted: true,
    sourceId: taskId,
  })
})
