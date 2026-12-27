import type { Floor, PlacedObject } from '@office/contracts'
import { specOf } from '../pieces/specs.ts'
import { CUT_HEIGHT, cutBehind } from './walls.ts'
import { type FloorPoint, toWorld } from './world.ts'

/** The room an object takes, in metres: for drawing it, pressing it and walking around it. */
export interface Footprint {
  object: PlacedObject
  x: number
  z: number
  /** Radians around y. */
  rotation: number
  w: number
  d: number
  bottom: number
  top: number
  blocks: boolean
}

/**
 * Walls are cut, and what hangs on them would be left in the air above the cut. It is drawn lower, on
 * the wall it belongs to; if not even that fits, it is cut with it. From above nothing changes.
 */
export function footprintOf(object: PlacedObject, floor: Floor, toCamera: FloorPoint): Footprint {
  const { size, blocks, mount } = specOf(object.piece)
  const [x, z] = [toWorld(object.position.x), toWorld(object.position.z)]
  const rotation = (object.rotation * Math.PI) / 180
  let [bottom, top] = [object.elevationMeters, object.elevationMeters + size.h]
  if (mount === 'wall') {
    const behind = { x: -Math.sin(rotation), z: -Math.cos(rotation) }
    const cut = CUT_HEIGHT[cutBehind(floor, toCamera, { x, z }, behind) ?? 'inner']
    if (top > cut) {
      bottom = Math.max(0, cut - size.h)
      top = cut
    }
  }
  return { object, x, z, rotation, w: size.w, d: size.d, bottom, top, blocks }
}
