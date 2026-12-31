import { describe, expect, it } from 'vitest'
import { Flight, takeNew } from '../src/marks/flight.ts'
import type { SceneSignal } from '../src/types.ts'

const FRAME = 1 / 60
const signal = (id: number, from = 'a', to = 'b'): SceneSignal => ({
  id,
  from: { type: 'agent', id: from },
  to: { type: 'agent', id: to },
})
const idsOf = (signals: readonly SceneSignal[]) => signals.map(({ id }) => id)

describe('the signals from one desk to another', () => {
  it('are played once, although the list keeps coming with the same ones in it', () => {
    const played = new Set<string>()
    expect(idsOf(takeNew([signal(1), signal(2)], played))).toEqual([1, 2])
    expect(takeNew([signal(1), signal(2)], played)).toEqual([])
    expect(idsOf(takeNew([signal(2), signal(3)], played))).toEqual([3])
  })

  it('are played once although the same one comes twice in the same list', () => {
    expect(takeNew([signal(7), signal(7)], new Set())).toHaveLength(1)
  })

  it('are not taken for those of another company, which also counts from one', () => {
    const played = new Set<string>()
    takeNew([signal(1), signal(2)], played)
    expect(idsOf(takeNew([signal(1, 'c', 'd'), signal(2, 'd', 'c')], played))).toEqual([1, 2])
  })
})

describe('a signal on its way', () => {
  /** What is seen of it in each frame, from when it is sent until it is over. */
  function watch(flight: Flight, isStill: boolean, frames = 600) {
    const seen: { at: number; fade: number }[] = []
    for (let i = 0; i < frames; i++) {
      flight.advance(FRAME, { isStill, now: i * FRAME * 1000 })
      if (flight.isOver) return seen
      seen.push({ at: flight.at, fade: flight.fade })
    }
    return seen
  }

  it('goes from one end to the other, and then fades', () => {
    const seen = watch(new Flight(0), false)
    expect(seen[0]?.at).toBeLessThan(0.01)
    expect(seen.at(-1)).toMatchObject({ at: 1, fade: expect.closeTo(0, 1) })
    const isBackwards = seen.some(({ at }, i) => at < (seen[i - 1]?.at ?? 0))
    expect(isBackwards).toBe(false)
    // A bit more than two seconds: enough to follow it with the eyes.
    expect(seen.length * FRAME).toBeGreaterThan(1.8)
    expect(seen.length * FRAME).toBeLessThan(2.6)
  })

  it('does not travel when less movement is asked for: the whole line is there', () => {
    const seen = watch(new Flight(0), true)
    expect(new Set(seen.map(({ at }) => at))).toEqual(new Set([1]))
    expect(new Set(seen.map(({ fade }) => fade))).toEqual(new Set([1]))
  })

  it('stops halfway in a pause, however long it is', () => {
    const flight = new Flight(0)
    for (let i = 0; i < 40; i++) flight.advance(FRAME, { isStill: false, now: 0 })
    const { at } = flight
    flight.advance(0, { isStill: false, now: 3_600_000 })
    expect(flight).toMatchObject({ at, isOver: false })
    expect(at).toBeGreaterThan(0.2)
    expect(at).toBeLessThan(0.9)
  })

  it('is no longer news if nobody was looking when it left', () => {
    // With the tab hidden nothing is drawn, and everything that has happened waits for the first frame.
    const old = new Flight(1000)
    old.advance(FRAME, { isStill: false, now: 61_000 })
    expect(old).toMatchObject({ at: 0, isOver: true })
    const recent = new Flight(60_000)
    recent.advance(FRAME, { isStill: false, now: 61_000 })
    expect(recent.isOver).toBe(false)
  })
})
