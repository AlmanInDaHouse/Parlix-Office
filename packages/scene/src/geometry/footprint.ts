import type { Floor, PlacedObject } from '@office/contracts'
import { specOf } from '../pieces/specs.ts'
import { CUT_HEIGHT, wallBehind } from './walls.ts'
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
 * What hangs on a wall is drawn against it, and not only near. Positions go by quarters of a tile, and
 * thicknesses do not, so a plan always leaves some air in between: it goes away here, not in the plan.
 *
 * Walls are cut, and what hangs on them would be left in the air above the cut. It is drawn lower, on
 * the wall it belongs to; if not even that fits, it is cut with it. From above nothing changes.
 */
export function footprintOf(object: PlacedObject, floor: Floor, toCamera: FloorPoint): Footprint {
  const { size, blocks, mount } = specOf(object.piece)
  let [x, z] = [toWorld(object.position.x), toWorld(object.position.z)]
  const rotation = (object.rotation * Math.PI) / 180
  let [bottom, top] = [object.elevationMeters, object.elevationMeters + size.h]
  if (mount === 'wall') {
    const behind = { x: -Math.sin(rotation), z: -Math.cos(rotation) }
    const wall = wallBehind(floor, toCamera, { x, z }, behind)
    const cut = CUT_HEIGHT[wall?.side ?? 'inner']
    // Askew, there is no face to put it against.
    if (wall && object.rotation % 90 === 0) {
      x += behind.x * (wall.gap - size.d / 2)
      z += behind.z * (wall.gap - size.d / 2)
    }
    if (top > cut) {
      bottom = Math.max(0, cut - size.h)
      top = cut
    }
  }
  return { object, x, z, rotation, w: size.w, d: size.d, bottom, top, blocks }
}
