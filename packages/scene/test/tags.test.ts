import { describe, expect, it } from 'vitest'
import { placeTags, type TagBox, type TagPlace } from '../src/overlay/layout.ts'
import { voiceOf } from '../src/overlay/voice.ts'
import { STATUS, type StatusKey } from '../src/status.ts'

const VIEW = { width: 1000, height: 700 }
const SIZES = [
  { name: 'label', w: 120, h: 28 },
  { name: 'icon', w: 28, h: 28 },
] as const
const tag = (id: string, x: number, y: number, rank = 1): TagBox => ({
  id,
  x,
  y,
  rank,
  sizes: SIZES,
})
type Box = Pick<TagPlace, 'left' | 'top' | 'w' | 'h'>
const overlap = (a: Box, b: Box) =>
  a.left < b.left + b.w && b.left < a.left + a.w && a.top < b.top + b.h && b.top < a.top + a.h
const clashes = (places: TagPlace[]) =>
  places.flatMap((a, i) =>
    places
      .slice(i + 1)
      .filter((b) => overlap(a, b))
      .map((b) => [a.id, b.id]),
  )

describe('placing the bubbles', () => {
  it('puts each one over its head, with the tail pointing at it', () => {
    const [place] = placeTags([tag('a', 500, 300)], VIEW)
    expect(place).toMatchObject({ size: 'label', left: 440, tail: 60 })
    expect((place?.top ?? 0) + 28 + (place?.stem ?? 0)).toBe(300)
  })

  it('does not put one on top of another', () => {
    const crowd = Array.from({ length: 12 }, (_, i) => tag(`${i}`, 200 + (i % 4) * 70, 300 + i * 9))
    expect(clashes(placeTags(crowd, VIEW))).toEqual([])
  })

  it('does not cover the head of somebody else when there is another place', () => {
    // Somebody stands right behind, so that their head is where the bubble would go.
    const head = { left: 490, top: 268, w: 20, h: 22 }
    const [place] = placeTags([tag('a', 500, 300)], VIEW, [head])
    if (!place) throw new Error('sin sitio')
    expect(overlap(place, head)).toBe(false)
    expect(place.size).toBe('label')
  })

  it('leaves whole the one that matters most, and makes the others smaller', () => {
    const row = [tag('libre', 150, 200, 5), tag('espera', 165, 202, 0), tag('otro', 180, 204, 4)]
    const wide = row.map((each) => ({
      ...each,
      sizes: [{ name: 'label' as const, w: 300, h: 60 }, SIZES[1]],
    }))
    const places = placeTags(wide, { width: 330, height: 230 })
    expect(places.find(({ id }) => id === 'espera')?.size).toBe('label')
    expect(places.filter(({ size }) => size === 'icon')).not.toEqual([])
  })

  it('says which one goes on top when they touch: the one that matters most', () => {
    const places = placeTags([tag('libre', 150, 200, 5), tag('espera', 165, 202, 0)], VIEW)
    const [libre, espera] = places
    expect(espera?.layer).toBeGreaterThan(libre?.layer ?? Number.POSITIVE_INFINITY)
  })

  it('takes the words first from the ones that matter least', () => {
    const crowd = Array.from({ length: 40 }, (_, i) =>
      tag(`${i}`, 60 + (i % 10) * 24, 120 + Math.floor(i / 10) * 24, i === 7 ? 0 : 5),
    )
    const words = placeTags(crowd, { width: 330, height: 260 }).filter(
      ({ size }) => size === 'label',
    )
    expect(words.map(({ id }) => id)).toEqual(['7'])
  })

  it('keeps them inside the picture while their figure is in it, and hides them when it is not', () => {
    const [left, high, gone] = placeTags(
      [tag('left', 12, 400), tag('high', 500, 10), tag('gone', 1200, 300)],
      VIEW,
    )
    expect(left?.left).toBeGreaterThanOrEqual(0)
    expect(high?.top).toBeGreaterThanOrEqual(0)
    expect(gone?.isHidden).toBe(true)
  })
})

describe('how much a bubble says', () => {
  const all = Object.keys(STATUS) as StatusKey[]
  const from = (closeness: number, isChosen = false) =>
    all.map((key) => [key, voiceOf(key, { closeness, isChosen })])

  it('only gives words, from far away, to what needs somebody', () => {
    expect(Object.fromEntries(from(1))).toEqual({
      idle: 'icon',
      working: 'icon',
      done: 'icon',
      waiting_approval: 'label',
      waiting_person: 'label',
      stuck: 'label',
      budget_stopped: 'label',
      halted: 'label',
    })
  })

  it('says how everybody is when one gets closer, and then what they are doing', () => {
    expect(new Set(from(1.6).map(([, size]) => size))).toEqual(new Set(['label']))
    expect(new Set(from(2.5).map(([, size]) => size))).toEqual(new Set(['full']))
  })

  it('says everything about the one that is pointed at', () => {
    expect(new Set(from(1, true).map(([, size]) => size))).toEqual(new Set(['full']))
  })
})
