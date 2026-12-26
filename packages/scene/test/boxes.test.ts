import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { Boxes } from '../src/geometry/boxes.ts'

describe('Boxes', () => {
  it('makes every triangle look the way its normal says', () => {
    for (const size of [
      [2, 1, 0.5],
      [0.5, 2, 1],
      [1, 0.5, 2],
      [1, 1, 1],
    ] as const) {
      const geometry = new Boxes().add([3, 1, -2], size).floor(0, 0, 2, 1).build()
      const [position, normal, index] = [
        geometry.getAttribute('position'),
        geometry.getAttribute('normal'),
        geometry.getIndex(),
      ]
      expect(index?.count).toBe(6 * 6 + 6)
      for (let i = 0; i < (index?.count ?? 0); i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) =>
          new Vector3().fromBufferAttribute(position, index?.getX(i + k) ?? 0),
        ) as [Vector3, Vector3, Vector3]
        const looks = b.clone().sub(a).cross(c.clone().sub(a)).normalize()
        const says = new Vector3().fromBufferAttribute(normal, index?.getX(i) ?? 0)
        expect(looks.dot(says), `${size}, triángulo ${i / 3}`).toBeCloseTo(1)
      }
    }
  })

  it('gives textures their real size, with the grain along the longest side', () => {
    const uv = new Boxes().add([0, 0, 0], [0.1, 0.2, 3]).build().getAttribute('uv')
    const us = Array.from({ length: 4 }, (_, i) => uv.getX(i))
    expect(Math.max(...us) - Math.min(...us)).toBeCloseTo(3)
  })

  it('turns a door on its hinge, with its normals', () => {
    const geometry = new Boxes()
      .add([1.5, 1, 0], [1, 2, 0.04], { turn: { x: 1, z: 0, angle: -Math.PI / 2 } })
      .build()
    geometry.computeBoundingBox()
    // A quarter turn to the right takes what pointed to +x towards +z.
    expect(geometry.boundingBox?.max.z).toBeCloseTo(1)
    expect(geometry.boundingBox?.max.x).toBeCloseTo(1.02)
    const normal = geometry.getAttribute('normal')
    const right = new Vector3().fromBufferAttribute(normal, 4)
    expect(right.z).toBeCloseTo(1)
  })

  it('leaves out the sides it is told to', () => {
    const geometry = new Boxes().add([0, 0, 0], [1, 1, 1], { skip: ['bottom', 'top'] }).build()
    expect(geometry.getIndex()?.count).toBe(4 * 6)
  })
})
