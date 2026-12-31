import { Matrix4, Vector3 } from 'three'
import type { Footprint } from '../geometry/footprint.ts'
import { specOf } from './specs.ts'

const scale = new Vector3()

/** Takes a drawing, which stands on the floor in the middle of nothing, to the place of its piece. */
export function placedAt(footprint: Footprint, into = new Matrix4()): Matrix4 {
  const { object, x, z, rotation, bottom, top } = footprint
  // Only what hangs on a low wall is flattened: everything else keeps its height.
  const flat = (top - bottom) / specOf(object.piece).size.h
  return into
    .makeRotationY(rotation)
    .scale(scale.set(1, flat, 1))
    .setPosition(x, bottom, z)
}
