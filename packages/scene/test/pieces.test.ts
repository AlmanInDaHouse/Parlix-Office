import { Box3, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { PIECES } from '../src/catalog/index.ts'
import { drawingOf } from '../src/pieces/registry.ts'
import { specOf } from '../src/pieces/specs.ts'

const boxOf = (id: string) => {
  const box = new Box3()
  for (const { geometry } of drawingOf(id).solids) {
    geometry.computeBoundingBox()
    if (geometry.boundingBox) box.union(geometry.boundingBox)
  }
  return box
}
const furniture = PIECES.filter((piece) => piece.category !== 'figure')

describe('the drawing of every piece', () => {
  it.each(furniture)('$id has the measures of the catalogue', ({ id, size }) => {
    const box = boxOf(id)
    const { x, y, z } = box.getSize(new Vector3())
    // Two centimetres of tolerance: a lamp or a wheel does not have to touch every side.
    expect(x).toBeLessThanOrEqual(size.w + 0.02)
    expect(z).toBeLessThanOrEqual(size.d + 0.02)
    expect(box.min.y).toBeGreaterThanOrEqual(-0.001)
    expect(box.max.y).toBeLessThanOrEqual(size.h + 0.02)
    expect(y).toBeGreaterThan(size.h * 0.93)
    expect(Math.max(x / size.w, z / size.d)).toBeGreaterThan(0.8)
  })

  it('can take another colour exactly when the catalogue says so', () => {
    for (const { id, tintable } of furniture) {
      expect(
        drawingOf(id).solids.some((solid) => solid.tint),
        id,
      ).toBe(tintable)
    }
  })

  it('keeps an unknown piece as a plain box', () => {
    expect(specOf('chair.from-the-future').size).toEqual({ w: 0.6, d: 0.6, h: 0.6 })
    expect(drawingOf('chair.from-the-future').solids).toHaveLength(1)
  })

  it('stays light: a sober volume does not need thousands of triangles', () => {
    for (const { id } of furniture) {
      const triangles = drawingOf(id).solids.reduce(
        (sum, { geometry }) => sum + geometry.getAttribute('position').count / 3,
        0,
      )
      expect(triangles, id).toBeLessThan(6000)
    }
  })
})
