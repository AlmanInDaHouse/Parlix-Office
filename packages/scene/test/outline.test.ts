import { describe, expect, it } from 'vitest'
import { outlineOf } from '../src/geometry/outline.ts'

const rect = (x: number, z: number, w: number, d: number) => ({ x, z, w, d })
const area = (loop: { x: number; z: number }[]) =>
  Math.abs(
    loop.reduce((sum, p, i) => {
      const q = loop[(i + 1) % loop.length] ?? p
      return sum + p.x * q.z - q.x * p.z
    }, 0) / 2,
  )

describe('outlineOf', () => {
  it('goes around a rectangle, in metres', () => {
    const [loop] = outlineOf([rect(2, 4, 6, 2)])
    expect(loop).toHaveLength(4)
    expect(loop).toContainEqual({ x: 1, z: 2 })
    expect(loop).toContainEqual({ x: 4, z: 3 })
  })

  it('joins the parts of an L-shaped room without an inner line', () => {
    const loops = outlineOf([rect(0, 0, 10, 4), rect(0, 4, 4, 6)])
    expect(loops).toHaveLength(1)
    expect(loops[0]).toHaveLength(6)
    expect(area(loops[0] ?? [])).toBeCloseTo((40 + 24) / 4)
  })

  it('keeps separate buildings apart and goes around a courtyard', () => {
    expect(outlineOf([rect(0, 0, 2, 2), rect(6, 0, 2, 2)])).toHaveLength(2)
    const ring = outlineOf([rect(0, 0, 6, 2), rect(0, 4, 6, 2), rect(0, 2, 2, 2), rect(4, 2, 2, 2)])
    expect(ring.map(area).sort((a, b) => a - b)).toEqual([1, 9])
  })

  it('does not get lost where two rooms only touch at a corner', () => {
    const loops = outlineOf([rect(0, 0, 2, 2), rect(2, 2, 2, 2)])
    expect(loops.map(area)).toEqual([1, 1])
  })

  it('grows outwards, also at inner corners', () => {
    const [loop] = outlineOf([rect(0, 0, 10, 4), rect(0, 4, 4, 6)], 0.5)
    // 5 × 2 plus 2 × 3, with half a metre all around its 20 m of edge.
    expect(area(loop ?? [])).toBeCloseTo(16 + 20 * 0.5 + 4 * 0.25)
    expect(loop).toContainEqual({ x: 2.5, z: 2.5 })
  })
})
