import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { type ActionBench, openActionBench, support } from './action-bench.ts'
import { reply } from './actions.ts'
import { finishes, plans, plansFor, uses } from './task-bench.ts'
import { agentCalled } from './work.ts'

// Somebody turns down what an agent wants to do outside (spec 301). It gets to know why and may propose something
// else, once. Nobody else gets to know why, and nothing is asked for again and again.

let bench: ActionBench
beforeAll(async () => {
  bench = await openActionBench()
})
beforeEach(() => bench.reset())
afterAll(() => bench?.close())

const WHY = 'No digas eso.'
const other = agentCalled('Agente de administración')
const reject = (row: Parameters<ActionBench['decide']>[0]) =>
  bench.decide(row, bench.marta, 'rejected')

/** The one that waits for somebody, once there is nothing else to do. */
async function pendingIn(taskId: string) {
  await bench.until(taskId, 'waiting_approval')
  const pending = (await bench.actionsOf(taskId)).filter(({ status }) => status === 'pending')
  const [row] = pending
  if (!row || pending.length > 1) throw new Error(`Hay ${pending.length} pendientes`)
  return row
}
/** The next one that waits, after this one has been turned down. */
async function afterRejecting(taskId: string) {
  const row = await pendingIn(taskId)
  await reject(row)
  return pendingIn(taskId)
}
const goesOf = (taskId: string) =>
  bench.turnsOf(taskId, 'work').filter(({ used }) => used.length === 0)
const whoKnows = (why = WHY) =>
  bench.asked.filter(({ parts }) => parts.some(({ text }) => text.includes(why)))
const lastUse = (taskId: string) => bench.turnsOf(taskId, 'work').at(-1)?.used.at(-1)

describe('what somebody turns down', () => {
  it('goes back to whoever proposed it, with why, and it can propose something else', async () => {
    const to = bench.newClient()
    bench.going([['Hola, Inés.'], ['Buenos días, Inés.']])
    const taskId = await bench.ask('Contesta a Inés.')
    const second = await afterRejecting(taskId)
    expect(second).toMatchObject({ args: { body: 'Buenos días, Inés.' } })

    const [, again] = goesOf(taskId)
    const note = again?.parts.find(({ kind }) => kind === 'note')
    expect(note).toMatchObject({ text: WHY, trusted: true })
    // And what it is about, which is not an order: it may be repeating somebody from outside.
    const before = again?.parts.filter(({ kind }) => kind === 'previous').map(({ text }) => text)
    expect(before?.some((text) => text.includes('Hola, Inés.'))).toBe(true)

    await bench.decide(second)
    const { result } = await bench.until(taskId, 'done')
    expect(result).not.toContain('No se ha hecho')
    await expect.poll(() => bench.inbox(to)).toHaveLength(1)
    expect(bench.inbox(to)[0]?.text).toContain('Buenos días')
  })

  it('tells why to nobody else: neither its review, nor another part, nor another plan', async () => {
    bench.newClient()
    const why = 'Eso solo lo sabe Marta.'
    let plansMade = 0
    bench.model(({ kind, used, parts, taskId }) => {
      const isDaughter = parts.some(({ text }) => text.includes('Mira el contrato.'))
      if (kind === 'plan' && isDaughter) return plans({ decision: 'close', closeReason: 'Mirado.' })
      if (kind === 'plan') {
        plansMade += 1
        return plansMade === 1
          ? plansFor(support.id, other.id)
          : plans({ decision: 'close', closeReason: 'Ya está todo.' })
      }
      if (kind !== 'work') return undefined
      const isFirst = parts.some(({ text }) => text.includes('Haz la parte 1.'))
      if (!isFirst) return finishes('La otra parte.')
      const isAgain = goesOf(taskId).filter(({ agent }) => agent === support.name).length > 1
      if (used.length === 0) return uses('mail.reply', reply(isAgain ? 'Buenos días.' : 'Hola.'))
      // What comes out of this one ends later, and gives rise to another plan.
      if (isAgain && used.length === 1) return uses('work.request', { text: 'Mira el contrato.' })
      return finishes('Hecho.')
    })
    const taskId = await bench.ask('Contesta a Inés, y mira otra cosa.')
    const { contentHash, id } = await pendingIn(taskId)
    await bench.decideAs(id, { contentHash, decision: 'rejected', note: why })
    await bench.decide(await pendingIn(taskId))
    await bench.until(taskId, 'done')
    expect(plansMade).toBe(2)
    const knew = whoKnows(why)
    expect(knew.length).toBeGreaterThan(0)
    expect(new Set(knew.map(({ kind, agent }) => `${kind} ${agent}`))).toEqual(
      new Set([`work ${support.name}`]),
    )
    // All of them are the same turn: each call has one more thing used than the one before.
    expect(knew.map(({ used }) => used.length)).toEqual([0, 1, 2])
  })

  it('is over the second time: the part is left undone, the result says it and the rest goes on', async () => {
    const to = bench.newClient()
    bench.going([['Hola, Inés.'], ['Buenos días, Inés.'], ['Buenas tardes, Inés.']])
    const taskId = await bench.ask('Contesta a Inés.')
    await reject(await afterRejecting(taskId))
    const { result } = await bench.until(taskId, 'done')
    expect(result).toContain('No se ha hecho «Responder a un cliente». No lo ha aprobado')
    expect(result).not.toContain(WHY)
    expect(goesOf(taskId)).toHaveLength(2)
    expect((await bench.actionsOf(taskId)).map(({ status }) => status)).toEqual([
      'rejected',
      'rejected',
    ])
    expect(bench.inbox(to)).toEqual([])
  })

  it('is said as well when it goes on without proposing anything else', async () => {
    bench.going([['Hola, Inés.'], []])
    const taskId = await bench.ask('Contesta a Inés.')
    await reject(await pendingIn(taskId))
    const { result } = await bench.until(taskId, 'done')
    expect(result).toContain('Intento 2.')
    expect(result).toContain('No se ha hecho «Responder a un cliente». No lo ha aprobado')
  })

  it('cannot be proposed again as it was, whoever it is that asks now', async () => {
    bench.going([['Hola, Inés.'], ['Hola, Inés.']])
    const taskId = await bench.ask('Contesta a Inés.')
    await reject(await pendingIn(taskId))
    await bench.until(taskId, 'done')
    expect(lastUse(taskId)?.failed).toContain('no lo ha aprobado')
    expect(await bench.actionsOf(taskId)).toHaveLength(1)
  })

  it('gives one chance for each, and not as many as it likes', async () => {
    const [ines, luis] = [bench.newClient(), bench.newClient()]
    bench.world.writers.set('hilo-ines', ines).set('hilo-luis', luis)
    const to = (thread: string, body: string) =>
      uses('mail.reply', reply(body, { threadId: `hilo-${thread}` }))
    bench.model(({ kind, used, taskId }) => {
      if (kind === 'plan') return plansFor(support.id)
      if (kind !== 'work') return undefined
      const goes = [
        [to('ines', 'Hola, Inés.')],
        // To write it better is the same chance. To write to somebody else as well is another one.
        [to('ines', 'Buenos días.'), to('luis', 'Hola, Luis.'), to('ines', 'Buenas tardes.')],
      ]
      return goes[goesOf(taskId).length - 1]?.[used.length] ?? finishes('Hecho.')
    })
    const taskId = await bench.ask('Contesta a Inés.')
    const second = await afterRejecting(taskId)
    expect(second.args).toMatchObject({ body: 'Buenas tardes.' })
    const refused = bench
      .turnsOf(taskId, 'work')
      .at(-1)
      ?.used.map(({ failed }) => failed)
    expect(refused).toEqual([null, expect.stringContaining('solo se puede una vez'), null])
    expect((await bench.actionsOf(taskId)).map(({ status }) => status)).toEqual([
      'rejected',
      'superseded',
      'pending',
    ])
    await bench.decide(second)
    await bench.until(taskId, 'done')
  })

  it('does not take back what somebody had approved next to it, nor is that one done twice', async () => {
    const [ines, luis] = [bench.newClient(), bench.newClient()]
    bench.world.writers.set('hilo-ines', ines).set('hilo-luis', luis)
    const to = (thread: string, body: string) =>
      uses('mail.reply', reply(body, { threadId: `hilo-${thread}` }))
    bench.model(({ kind, used, taskId }) => {
      if (kind === 'plan') return plansFor(support.id)
      if (kind !== 'work') return undefined
      const goes = [
        [to('ines', 'Hola, Inés.'), to('luis', 'Hola, Luis.')],
        [to('ines', 'Hola otra vez.'), to('luis', 'Buenos días, Luis.')],
      ]
      return goes[goesOf(taskId).length - 1]?.[used.length] ?? finishes('Hecho.')
    })
    const taskId = await bench.ask('Contesta a Inés y a Luis.')
    await bench.until(taskId, 'waiting_approval')
    const [first, second] = await bench.actionsOf(taskId)
    if (!first || !second) throw new Error('Faltan acciones')
    // It waits for both to be decided: nobody does a part again for half of it.
    await bench.advancesAfter(taskId, () => reject(second))
    const works = (await bench.kindsOf(taskId)).filter((kind) => kind.startsWith('work'))
    expect(works).toEqual(['work done'])
    await bench.decide(first)
    await bench.decide(await pendingIn(taskId))
    await bench.until(taskId, 'done')
    expect(bench.turnsOf(taskId, 'work').at(-2)?.used.at(0)?.failed).toContain('ya está hecho')
    await expect.poll(() => bench.inbox(luis)).toHaveLength(1)
    expect(bench.inbox(ines)).toHaveLength(1)
    expect(bench.inbox(ines)[0]?.text).toContain('Hola, Inés.')
  })
})

describe('with the review of the part', () => {
  it('what comes out of a rejection is not done once more because of it', async () => {
    bench.going([['Hola, Inés.'], ['Buenos días, Inés.'], ['Nunca.']], [[], ['Falta algo.']])
    const taskId = await bench.ask('Contesta a Inés.')
    await bench.decide(await afterRejecting(taskId))
    const { result } = await bench.until(taskId, 'done')
    expect(result).toContain('Falta algo.')
    expect(goesOf(taskId)).toHaveLength(2)
  })

  it('what is turned down after it was done again has its chance too, and no more', async () => {
    bench.going(
      [['Hola, Inés.'], ['Buenos días, Inés.'], ['Buenas tardes, Inés.'], ['Nunca.']],
      [['Falta saludar mejor.']],
    )
    const taskId = await bench.ask('Contesta a Inés.')
    await expect.poll(() => bench.actionsOf(taskId)).toHaveLength(2)
    await reject(await afterRejecting(taskId))
    await bench.until(taskId, 'done')
    expect(goesOf(taskId)).toHaveLength(3)
    expect((await bench.actionsOf(taskId)).map(({ status }) => status)).toEqual([
      'withdrawn',
      'rejected',
      'rejected',
    ])
  })

  it.each([
    ['is fine', []],
    ['is not', ['Falta saludar mejor.']],
  ])(
    'is done again once when somebody turns it down meanwhile, and the review %s',
    async (_how, problems) => {
      bench.going(
        [['Hola, Inés.'], ['Buenos días, Inés.'], ['Nunca.']],
        [problems, ['Falta algo.']],
      )
      const reviewed = Promise.withResolvers<void>()
      const answer = bench.currentModel()
      bench.model(async (turn) => {
        if (turn.kind === 'review') await reviewed.promise
        return answer(turn)
      })
      const taskId = await bench.ask('Contesta a Inés.')
      await expect.poll(() => bench.turnsOf(taskId, 'review')).toHaveLength(1)
      await reject(await bench.actionOf(taskId))
      expect(goesOf(taskId)).toHaveLength(1)
      reviewed.resolve()
      await bench.decide(await pendingIn(taskId))
      await bench.until(taskId, 'done')
      const goes = goesOf(taskId)
      expect(goes).toHaveLength(2)
      expect(goes[1]?.parts.find(({ kind }) => kind === 'note')).toMatchObject({ text: WHY })
      const isTold = goes[1]?.parts.some(({ text }) => text.includes('Falta saludar mejor.'))
      expect(isTold).toBe(problems.length > 0)
    },
  )
})

it('what expires is not asked for again by itself', async () => {
  bench.going([['Hola, Inés.'], ['Buenos días, Inés.']])
  const taskId = await bench.ask('Contesta a Inés.')
  const row = await pendingIn(taskId)
  bench.pass(8 * 86_400_000)
  await bench.wakeAction(row.id)
  const { result } = await bench.until(taskId, 'done')
  bench.pass(-8 * 86_400_000)
  expect(result).toContain('Ha caducado')
  expect(goesOf(taskId)).toHaveLength(1)
})
