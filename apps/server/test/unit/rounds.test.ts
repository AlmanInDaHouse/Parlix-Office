import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openRounds } from '../../src/worker/rounds.ts'

// What a worker goes and looks at every so often, such as whether a client has written.

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

function session() {
  const over = new AbortController()
  const during = <T>(what: () => Promise<T>) => what()
  return { end: () => over.abort(), its: { over: over.signal, during } as never }
}

it('looks at once and every so often, and never twice at the same time', async () => {
  const { its, end } = session()
  let looking = 0
  let most = 0
  const look = vi.fn(async () => {
    most = Math.max(most, ++looking)
    // Slower than the time between two of them.
    await new Promise((resolve) => setTimeout(resolve, 250))
    looking--
  })
  openRounds([{ name: 'mirar', everyMs: 100, look }], its)
  await vi.advanceTimersByTimeAsync(0)
  expect(look).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1000)
  expect(look).toHaveBeenCalledTimes(3)
  expect(most).toBe(1)
  end()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(look.mock.calls.length).toBeLessThanOrEqual(4)
})

it('goes on after one that fails, and the rest do not get to know', async () => {
  const complaints = vi.spyOn(console, 'error').mockImplementation(() => {})
  // Nobody has to know of what passes in a moment: only of what lasts.
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now())
  const { its, end } = session()
  const fails = vi.fn(async () => {
    throw new Error('no contesta')
  })
  const look = vi.fn(async () => {})
  openRounds(
    [
      { name: 'mirar lo roto', everyMs: 100, look: fails },
      { name: 'mirar lo sano', everyMs: 100, look },
    ],
    its,
  )
  await vi.advanceTimersByTimeAsync(350)
  expect(fails).toHaveBeenCalledTimes(4)
  expect(look).toHaveBeenCalledTimes(4)
  expect(complaints).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(complaints).toHaveBeenCalledOnce()
  expect(complaints.mock.calls.flat().join(' ')).toContain('mirar lo roto')
  end()
  vi.restoreAllMocks()
})
