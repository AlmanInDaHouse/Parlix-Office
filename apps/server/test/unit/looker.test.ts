import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { looker } from '../../src/worker/looker.ts'

const complaints = vi.spyOn(console, 'error').mockImplementation(() => {})
let stop: AbortController
beforeEach(() => {
  vi.useFakeTimers()
  complaints.mockClear()
  stop = new AbortController()
})
afterEach(() => {
  stop.abort()
  vi.useRealTimers()
})

const seconds = (count: number) => vi.advanceTimersByTimeAsync(count * 1000)
/** A look that ends when the test says so. It writes down if it was at everything. */
function watch() {
  const looks: boolean[] = []
  const ends: PromiseWithResolvers<void>[] = []
  const ask = looker((all) => {
    looks.push(all)
    const end = Promise.withResolvers<void>()
    ends.push(end)
    return end.promise
  }, stop.signal)
  const settle = async (how: 'resolve' | 'reject') => {
    ends.shift()?.[how](new Error('no contesta') as never)
    await seconds(0)
  }
  return { ask, looks, works: () => settle('resolve'), fails: () => settle('reject') }
}

it('looks once at a time, and once more for all who ask in the meantime', async () => {
  const { ask, looks, works } = watch()
  ask()
  for (let i = 0; i < 5; i++) ask()
  expect(looks).toEqual([false])
  await works()
  expect(looks).toEqual([false, false])
  await works()
  await seconds(600)
  expect(looks).toHaveLength(2)
})

it('says that it has failed and looks again by itself, each time later, until it works', async () => {
  const { ask, looks, works, fails } = watch()
  ask()
  await fails()
  expect(complaints).toHaveBeenCalledTimes(1)
  for (const [time, later] of [1, 2, 4].entries()) {
    await seconds(later - 0.01)
    expect(looks).toHaveLength(time + 1)
    await seconds(0.01)
    expect(looks).toHaveLength(time + 2)
    await fails()
  }
  await seconds(8)
  await works()
  await seconds(600)
  expect(looks).toHaveLength(5)
  ask()
  await fails()
  await seconds(1)
  expect(looks).toHaveLength(7)
})

it('makes nobody wait because the last one failed', async () => {
  const { ask, looks, works, fails } = watch()
  ask()
  for (let i = 0; i < 5; i++) {
    await fails()
    ask()
  }
  expect(looks).toHaveLength(6)
  await works()
  await seconds(600)
  expect(looks).toHaveLength(6)
})

it('is not happy until one at everything works, if somebody has asked for that', async () => {
  const { ask, looks, works, fails } = watch()
  ask()
  ask(true)
  ask()
  await works()
  await fails()
  ask()
  await fails()
  await seconds(2)
  await works()
  ask()
  expect(looks).toEqual([false, true, true, true, false])
})

it('looks no more once it is told to stop', async () => {
  const { ask, looks, fails } = watch()
  ask()
  await fails()
  stop.abort()
  await seconds(600)
  ask()
  expect(looks).toHaveLength(1)
  expect(complaints).toHaveBeenCalledTimes(1)
})
