import { DrizzleQueryError } from 'drizzle-orm'
import pg from 'pg'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { askPostgres, insist, isOutage, PostgresFailed } from '../../src/db/outage.ts'

/** How long it was asked to wait, each time. Nobody waits here: only the clock goes on. */
const waited = vi.hoisted((): number[] => [])
vi.mock('node:timers/promises', () => ({
  setTimeout: async (ms: number) => {
    waited.push(ms)
    vi.advanceTimersByTime(ms)
  },
}))
vi.useFakeTimers({ toFake: ['performance'] })
const complaints = vi.spyOn(console, 'error').mockImplementation(() => {})
const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {})
afterEach(() => {
  waited.length = 0
  complaints.mockReset()
  warnings.mockClear()
})

/** What Postgres answers, as it comes out of `pg`. */
const answer = (code: string) =>
  Object.assign(new pg.DatabaseError('lo que sea', 10, 'error'), { code })
/** What the system says when there is nobody there. */
const noConnection = (code: string) => Object.assign(new Error(`connect ${code}`), { code })
const ofQuery = (cause: Error) => new DrizzleQueryError('select $1', ['x'], cause)

/** As `pg` 8 says it, without any code. */
const CUTS = [
  'Connection terminated',
  'Connection terminated unexpectedly',
  'Client has encountered a connection error and is not queryable',
  'Client was closed and is not queryable',
  'timeout expired',
]

describe('an outage of Postgres', () => {
  it.each(['08006', '53300', '57P01', '57P03', '58030', '40001', '40P01'])(
    'is that it says %s',
    (code) => {
      expect(isOutage(answer(code))).toBe(true)
      expect(isOutage(ofQuery(answer(code)))).toBe(true)
      expect(isOutage(new Error('otra cosa', { cause: ofQuery(answer(code)) }))).toBe(true)
    },
  )
  it.each(['ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT'])(
    'is that asking it gives %s, and not that asking somebody else does',
    async (code) => {
      expect(isOutage(ofQuery(noConnection(code)))).toBe(true)
      const asking = askPostgres(() => Promise.reject(noConnection(code)))
      await expect(asking).rejects.toSatisfy(isOutage)
      const fetching = new TypeError('fetch failed', { cause: noConnection(code) })
      for (const other of [noConnection(code), fetching]) expect(isOutage(other)).toBe(false)
    },
  )
  it.each(CUTS)('is that its connection says «%s»', (message) => {
    expect(isOutage(ofQuery(new Error(message)))).toBe(true)
    expect(isOutage(new PostgresFailed(new Error(message)))).toBe(true)
    expect(isOutage(new Error(message))).toBe(false)
  })
  it.each(['23505', '42501', '22P02', '57014', '3D000', 'P0001'])('is not %s', (code) => {
    expect(isOutage(ofQuery(answer(code)))).toBe(false)
    expect(isOutage(new PostgresFailed(answer(code)))).toBe(false)
  })
  it('is nothing that nobody knows', () => {
    for (const other of [new Error('algo'), ofQuery(new Error('algo')), undefined, 'ECONNRESET']) {
      expect(isOutage(other)).toBe(false)
    }
  })
})

describe('insist', () => {
  const WHAT = 'el flujo test.asks (x)'
  const open = new AbortController().signal
  const cut = ofQuery(answer('57P01'))

  it('does it again until it works', async () => {
    const work = vi.fn().mockRejectedValueOnce(cut).mockResolvedValue('hecho')
    await expect(insist(WHAT, work, open)).resolves.toBe('hecho')
    expect(work).toHaveBeenCalledTimes(2)
    expect(complaints).not.toHaveBeenCalled()
  })

  it('gives up at once if what fails is something else', async () => {
    const work = vi.fn().mockRejectedValue(answer('23505'))
    await expect(insist(WHAT, work, open)).rejects.toMatchObject({ code: '23505' })
    expect(work).toHaveBeenCalledTimes(1)
  })

  it('unless whoever asks knows what is for good: then it says it, and does it again', async () => {
    const work = vi
      .fn()
      .mockRejectedValueOnce(new Error('nadie lo ha visto nunca'))
      .mockRejectedValue(new RangeError('para siempre'))
    const isForGood = (error: unknown) => error instanceof RangeError
    await expect(insist(WHAT, work, open, isForGood)).rejects.toThrow('para siempre')
    expect(work).toHaveBeenCalledTimes(2)
    expect(complaints).toHaveBeenCalledTimes(1)
    expect(complaints.mock.lastCall?.[0]).toContain(WHAT)
  })

  it('says what goes on failing, and why: not at once, but every few minutes for as long as it does', async () => {
    // A full disk does not empty itself.
    const full = ofQuery(answer('53100'))
    const start = performance.now()
    const when: number[] = []
    complaints.mockImplementation((said) => {
      expect(said).toContain(WHAT)
      expect(said).toContain('53100')
      when.push(Math.floor((performance.now() - start) / 1000))
    })
    const work = async () => {
      if (performance.now() - start < 16 * 60_000) throw full
    }
    await insist(WHAT, work, open)
    expect(when).toEqual([11, 311, 611, 911])
  })

  it.each([
    ['5 seconds if it passes by itself', cut, 5000],
    ['5 minutes if nobody knows what it is', new Error('nadie lo ha visto nunca'), 300_000],
  ])('waits longer each time, up to %s', async (_top, failure, top) => {
    const work = vi.fn().mockResolvedValue('hecho')
    for (let times = 0; times < 15; times++) work.mockRejectedValueOnce(failure)
    await insist(WHAT, work, open, () => false)
    expect(waited).toHaveLength(15)
    expect(waited.slice(0, 5)).toEqual([100, 200, 400, 800, 1600])
    expect(waited).toEqual(waited.toSorted((one, other) => one - other))
    expect(waited.at(-1)).toBe(top)
  })

  it('does not do it again, nor for the first time, once it is told to stop', async () => {
    const stop = new AbortController()
    const work = vi.fn(async () => {
      stop.abort()
      throw cut
    })
    await expect(insist(WHAT, work, stop.signal)).rejects.toThrow()
    await expect(insist(WHAT, work, stop.signal)).rejects.toThrow()
    expect(work).toHaveBeenCalledTimes(1)
  })
})
