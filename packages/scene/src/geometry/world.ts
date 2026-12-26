import { type Floor, floorBounds, TILE_METERS } from '@office/contracts'

/** Plan tiles to world metres. The world uses the plan's axes: x right, z towards the viewer, y up. */
export const toWorld = (tiles: number) => tiles * TILE_METERS

/** A point on the floor, in metres. */
export interface FloorPoint {
  x: number
  z: number
}

export interface WorldBounds {
  center: [number, number]
  width: number
  depth: number
}

export function worldBounds(floor: Floor): WorldBounds {
  const bounds = floorBounds(floor) ?? { minX: -10, minZ: -10, maxX: 10, maxZ: 10 }
  return {
    center: [toWorld((bounds.minX + bounds.maxX) / 2), toWorld((bounds.minZ + bounds.maxZ) / 2)],
    width: toWorld(bounds.maxX - bounds.minX),
    depth: toWorld(bounds.maxZ - bounds.minZ),
  }
}
