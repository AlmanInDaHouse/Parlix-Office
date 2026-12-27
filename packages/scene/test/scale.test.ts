import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { scaleTeller } from '../src/camera/scale.ts'

describe('telling how many pixels a metre takes', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const listen = () => {
    const told: number[] = []
    const teller = scaleTeller((pixels) => told.push(pixels))
    /** One frame after another, sixty per second. */
    const draw = (zooms: number[]) => {
      for (const zoom of zooms) {
        teller.see(zoom)
        vi.advanceTimersByTime(1000 / 60)
      }
    }
    return { told, draw, stop: teller.stop }
  }
  /** Twice as close in the time that the camera takes to go somewhere. */
  const approach = Array.from({ length: 37 }, (_, i) => 40 * 2 ** (i / 36))

  it('says it as soon as there is a picture', () => {
    const { told, draw } = listen()
    draw([40])
    expect(told).toEqual([40])
  })

  it('follows the camera in a few steps, and ends in the exact one', () => {
    const { told, draw } = listen()
    draw([40, ...approach])
    vi.advanceTimersByTime(1000)
    expect(told.at(-1)).toBeCloseTo(80, 9)
    expect(told.length).toBeGreaterThan(3)
    expect(told.length).toBeLessThan(12)
  })

  it('waits until it stops when it hardly changes', () => {
    const { told, draw } = listen()
    draw([40, 40.4, 40.8, 41.2])
    expect(told).toEqual([40])
    vi.advanceTimersByTime(1000)
    expect(told).toEqual([40, 41.2])
  })

  it('notices that it has stopped although somebody goes on walking', () => {
    const { told, draw } = listen()
    draw([40, 41, ...Array.from({ length: 60 }, () => 41)])
    expect(told).toEqual([40, 41])
  })

  it('says nothing when it goes back to where it was, or when nobody is there any more', () => {
    const { told, draw, stop } = listen()
    draw([40, 41, 40])
    vi.advanceTimersByTime(1000)
    draw([42])
    stop()
    vi.advanceTimersByTime(1000)
    expect(told).toEqual([40])
  })
})
