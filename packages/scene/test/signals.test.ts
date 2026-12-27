import { describe, expect, it } from 'vitest'
import { takeNew } from '../src/marks/played.ts'
import type { SceneSignal } from '../src/types.ts'

const signal = (id: number): SceneSignal => ({
  id,
  from: { type: 'agent', id: 'a' },
  to: { type: 'agent', id: 'b' },
})

describe('the signals from one desk to another', () => {
  it('are played once, although the list keeps coming with the same ones in it', () => {
    const played = new Set<number>()
    expect(takeNew([signal(1), signal(2)], played).map(({ id }) => id)).toEqual([1, 2])
    expect(takeNew([signal(1), signal(2)], played)).toEqual([])
    expect(takeNew([signal(2), signal(3)], played).map(({ id }) => id)).toEqual([3])
  })

  it('are played once although the same one comes twice in the same list', () => {
    expect(takeNew([signal(7), signal(7)], new Set())).toHaveLength(1)
  })
})
