import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { readContext } from '../../src/modules/agents/index.ts'
import {
  finishes,
  openTaskBench,
  plansFor,
  reviews,
  type TaskBench,
  textsOf,
  uses,
} from './task-bench.ts'
import { agentCalled, orchestrator, stepsOf } from './work.ts'

// What an agent does is looked at by another one, with another model (spec 203). That nobody looks at their
// own work is kept by the database: test/db/tasks-tables.test.ts.

let bench: TaskBench
beforeAll(async () => {
  bench = await openTaskBench()
})
afterEach(() => bench.model(() => undefined))
afterAll(() => bench?.close())

const OFFER = 'Prepara una oferta para climatizar un local de 60 m² con falso techo.'
const [marketing, accounts] = [
  agentCalled('Agente de marketing'),
  agentCalled('Agente de administración'),
]
const steps = (taskId: string) => stepsOf(bench.test.database, bench.orgId, taskId)

it('is done by the orchestrator with the model of whoever reviews, with what was made in front', async () => {
  const taskId = await bench.ask(OFFER)
  const { documents } = await bench.until(taskId, 'done')
  const all = await steps(taskId)
  const [work, review] = [
    all.find(({ kind }) => kind === 'work'),
    all.find(({ kind }) => kind === 'review'),
  ]
  expect(review).toMatchObject({
    agentId: orchestrator.id,
    reviewsStepId: work?.id,
    reviewsAgentId: marketing.id,
  })
  const [ofWork, ofReview] = await bench.inCompany(async (tx) => [
    await readContext(tx, work?.id ?? ''),
    await readContext(tx, review?.id ?? ''),
  ])
  expect(ofWork?.model).toBe('simulado-worker')
  expect(ofReview).toMatchObject({ model: 'simulado-reviewer', tools: [] })
  // The offer itself, what the agent says about it, what was asked and what it looked up.
  const [turn] = bench.turnsOf(taskId, 'review')
  const offer = turn?.parts.find(({ kind }) => kind === 'document')
  expect(offer?.sourceId).toBe(documents[0]?.id)
  expect(offer?.text).toContain('Total sin IVA')
  expect(turn && textsOf(turn, 'previous')).toEqual([expect.stringContaining('He preparado')])
  expect(turn && textsOf(turn, 'task')).toEqual([expect.stringContaining('60 m²')])
  expect(turn?.parts.map(({ kind }) => kind)).toContain('tool_result')
})

describe('work that does not pass', () => {
  /** Says what is wrong with each go, and nothing once there is nothing left. */
  const finding = (...problems: string[][]) => {
    let done = 0
    let looked = 0
    bench.model(({ kind }) => {
      if (kind === 'plan') return plansFor(accounts.id)
      if (kind === 'work') return finishes(`Intento ${++done}.`)
      return kind === 'review' ? reviews(...(problems[looked++] ?? [])) : undefined
    })
  }

  it('is done once more, with what was wrong in front', async () => {
    finding(['Falta el importe.'])
    const taskId = await bench.ask('Mira la factura.')
    const { result } = await bench.until(taskId, 'done')
    expect(await bench.kindsOf(taskId)).toEqual([
      'plan done',
      'assign done',
      'work done',
      'review done',
      'work done',
      'review done',
      'close done',
    ])
    const [first, second] = bench.turnsOf(taskId, 'work')
    expect(first && textsOf(first, 'previous')).toEqual([])
    expect(second && textsOf(second, 'previous')).toEqual([
      expect.stringContaining('Intento 1.'),
      expect.stringContaining('Falta el importe.'),
    ])
    // Whoever looks at it again sees only what there is now.
    const [, again] = bench.turnsOf(taskId, 'review')
    expect(again && textsOf(again, 'previous')).toEqual([expect.stringContaining('Intento 2.')])
    expect(result).toContain('Intento 2.')
    expect(result).not.toContain('Intento 1.')
    expect(result).not.toContain('Falta el importe.')
  })

  it('goes on if it does not pass the second time either, and everybody can see why', async () => {
    finding(['Falta el importe.'], ['Sigue faltando el importe.'])
    const taskId = await bench.ask('Mira la factura.')
    const { result, steps: seen } = await bench.until(taskId, 'done')
    expect(bench.turnsOf(taskId, 'work')).toHaveLength(2)
    expect(result).toContain('Intento 2.')
    expect(result).toContain('Sigue faltando el importe.')
    const last = seen.filter(({ kind }) => kind === 'review').at(-1)
    expect(last?.summary).toContain('Sigue faltando el importe.')
  })
})

it('each part gets what the ones before left done, once it has been looked at', async () => {
  bench.model(({ kind, agent }) => {
    if (kind === 'plan') return plansFor(accounts.id, marketing.id)
    return kind === 'work' ? finishes(`Lo de ${agent}.`) : undefined
  })
  const taskId = await bench.ask('Mira la factura y prepara la respuesta.')
  const { task: card } = await bench.until(taskId, 'done')
  expect(await bench.kindsOf(taskId)).toEqual([
    'plan done',
    'assign done',
    'work done',
    'review done',
    'assign done',
    'work done',
    'review done',
    'close done',
  ])
  const [, second] = bench.turnsOf(taskId, 'work')
  expect(second && textsOf(second, 'previous')).toEqual([
    expect.stringContaining(`Lo de ${accounts.name}.`),
  ])
  expect(card.departmentIds).toEqual([accounts.departmentId, marketing.departmentId])
})

it('what comes from outside goes on being so in what is reviewed and in what comes next', async () => {
  const leaflet = 'Folleto del fabricante: serie Ventora Slim'
  bench.model(({ kind, agent, used }) => {
    if (kind === 'plan') return plansFor(marketing.id, accounts.id)
    if (kind !== 'work') return undefined
    if (agent !== marketing.name || used.length > 0) return finishes('Mirado.')
    return uses('documents.search', { query: 'folleto Ventora Slim' })
  })
  const taskId = await bench.ask('Mira qué dice el folleto.')
  await bench.until(taskId, 'done')
  const [review] = bench.turnsOf(taskId, 'review')
  const next = bench.turnsOf(taskId, 'work').find(({ agent }) => agent === accounts.name)
  for (const turn of [review, next]) {
    expect(turn?.parts.find(({ kind }) => kind === 'previous')?.trusted).toBe(false)
  }
  const second = (await steps(taskId)).filter(({ kind }) => kind === 'work').at(-1)
  const context = await bench.inCompany((tx) => readContext(tx, second?.id ?? ''))
  expect(context?.pieces.flatMap(({ dataUsed }) => dataUsed)).toContainEqual(
    expect.objectContaining({ label: leaflet, trusted: false }),
  )
})
