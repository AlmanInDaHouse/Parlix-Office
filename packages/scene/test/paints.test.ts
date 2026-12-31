import { BoxGeometry, Color, Float32BufferAttribute } from 'three'
import { describe, expect, it } from 'vitest'
import { dress, GLOWS, PAINTS } from '../src/materials/paints.ts'

const cornerOf = (geometry: BoxGeometry, i = 0) => {
  const [color, finish] = [geometry.getAttribute('color'), geometry.getAttribute('finish')]
  return {
    color: [color.getX(i), color.getY(i), color.getZ(i)].map((value) => expect.closeTo(value, 4)),
    roughness: finish.getX(i),
    metalness: finish.getY(i),
    tint: finish.getZ(i),
    glow: Math.round(finish.getW(i) * 255),
  }
}

describe('what each corner says that it is made of', () => {
  it('is the paint, with the colour that is laid over it', () => {
    const { color, roughness, metalness, tint, glow } = cornerOf(
      dress(new BoxGeometry(), 'metal', { color: '#808080' }) as BoxGeometry,
    )
    expect(new Color(PAINTS.metal.color).multiply(new Color('#808080')).toArray()).toEqual(color)
    expect(roughness).toBeCloseTo(PAINTS.metal.roughness, 2)
    expect(metalness).toBeCloseTo(PAINTS.metal.metalness, 2)
    expect([tint, glow]).toEqual([0, 0])
  })

  it('leaves woods and cloths as their material says, and only colours them', () => {
    const corner = cornerOf(dress(new BoxGeometry(), 'oak', { tint: 0.5 }) as BoxGeometry)
    expect([1, 1, 1]).toEqual(corner.color)
    expect(corner).toMatchObject({ roughness: 1, metalness: 0, glow: 0 })
    expect(corner.tint).toBeCloseTo(0.5, 2)
  })

  it('says which light it is with its place in the list, counting from one', () => {
    GLOWS.forEach((glow, index) => {
      const [name] = Object.entries(PAINTS).find(
        ([, paint]) => 'glow' in paint && paint.glow === glow,
      ) ?? ['']
      expect(cornerOf(dress(new BoxGeometry(), name) as BoxGeometry).glow, glow).toBe(index + 1)
    })
  })

  it('keeps the shades that a body brings, like the edge of a leaf', () => {
    const geometry = new BoxGeometry()
    const { count } = geometry.getAttribute('position')
    const shades = Array.from({ length: count * 3 }, (_, i) => (i < 3 ? 0.5 : 1))
    geometry.setAttribute('color', new Float32BufferAttribute(shades, 3))
    dress(geometry, 'leaf')
    expect([0.5, 0.5, 0.5]).toEqual(cornerOf(geometry, 0).color)
    expect([1, 1, 1]).toEqual(cornerOf(geometry, 1).color)
  })
})
