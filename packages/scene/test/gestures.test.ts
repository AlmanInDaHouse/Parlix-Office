import { describe, expect, it } from 'vitest'
import { Gestures } from '../src/input/gestures.ts'

function recorder() {
  const seen: string[] = []
  const gestures = new Gestures({
    onDrag: (dx, dy) => seen.push(`drag ${dx},${dy}`),
    onPinch: (at, factor) => seen.push(`pinch ${at.x},${at.y} ×${factor.toFixed(2)}`),
    onTap: ({ x, y }) => seen.push(`tap ${x},${y}`),
  })
  return { gestures, seen }
}

describe('telling a press from a drag', () => {
  it('is a press when it goes up where it went down, even with a shaky hand', () => {
    const { gestures, seen } = recorder()
    gestures.down(1, 'mouse', { x: 100, y: 100 })
    gestures.move(1, { x: 102, y: 101 })
    gestures.up(1)
    expect(seen).toEqual(['tap 100,100'])
  })

  it('is a drag as soon as it moves for real, and then it is never a press', () => {
    const { gestures, seen } = recorder()
    gestures.down(1, 'mouse', { x: 100, y: 100 })
    gestures.move(1, { x: 110, y: 100 })
    gestures.move(1, { x: 111, y: 103 })
    gestures.move(1, { x: 100, y: 100 })
    gestures.up(1)
    expect(seen).toEqual(['drag 10,0', 'drag 1,3', 'drag -11,-3'])
  })

  it('forgives more to a finger than to a mouse', () => {
    const press = (kind: string) => {
      const { gestures, seen } = recorder()
      gestures.down(1, kind, { x: 0, y: 0 })
      gestures.move(1, { x: 7, y: 0 })
      gestures.up(1)
      return seen[0]?.split(' ')[0]
    }
    expect(press('mouse')).toBe('drag')
    expect(press('touch')).toBe('tap')
  })

  it('pinches with two fingers around the middle, and lifting one is not a press', () => {
    const { gestures, seen } = recorder()
    gestures.down(1, 'touch', { x: 100, y: 100 })
    gestures.down(2, 'touch', { x: 200, y: 100 })
    gestures.move(2, { x: 300, y: 100 })
    gestures.up(2)
    gestures.up(1)
    expect(seen).toEqual(['drag 50,0', 'pinch 200,100 ×2.00'])
  })

  it('forgets a finger that the system takes away', () => {
    const { gestures, seen } = recorder()
    gestures.down(1, 'touch', { x: 0, y: 0 })
    gestures.cancel(1)
    gestures.move(1, { x: 50, y: 0 })
    gestures.up(1)
    expect(seen).toEqual([])
  })

  it('lets go when the button was released where nobody could hear it', () => {
    const { gestures, seen } = recorder()
    gestures.down(1, 'mouse', { x: 100, y: 100 })
    gestures.move(1, { x: 110, y: 100 })
    // It went out of the window, the button went up out there, and now it comes back.
    gestures.move(1, { x: 400, y: 300 }, false)
    gestures.move(1, { x: 420, y: 300 }, false)
    expect(gestures.isDragging).toBe(false)
    expect(seen).toEqual(['drag 10,0'])
  })

  it('does not take a finger away because a mouse goes by', () => {
    const { gestures, seen } = recorder()
    gestures.down(2, 'touch', { x: 50, y: 50 })
    gestures.move(1, { x: 300, y: 300 }, false)
    gestures.up(2)
    expect(seen).toEqual(['tap 50,50'])
  })
})
