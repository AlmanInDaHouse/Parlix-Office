import { type Floor, floorBounds, TILE_METERS } from '@office/contracts'

/** Plan tiles to world metres. The world uses the plan's axes: x right, z towards the viewer, y up. */
export const toWorld = (tiles: number) => tiles * TILE_METERS

/** A point on the floor, in metres. */
export interface FloorPoint {
  x: number
  z: number
}

export interface Area {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

/** The rectangle around the building, in metres. */
export interface WorldBounds {
  center: [number, number]
  width: number
  depth: number
  /** Where there is floor: an L leaves a corner of that rectangle empty. */
  areas: readonly Area[]
}

export function worldBounds(floor: Floor): WorldBounds {
  const bounds = floorBounds(floor) ?? { minX: -10, minZ: -10, maxX: 10, maxZ: 10 }
  return {
    center: [toWorld((bounds.minX + bounds.maxX) / 2), toWorld((bounds.minZ + bounds.maxZ) / 2)],
    width: toWorld(bounds.maxX - bounds.minX),
    depth: toWorld(bounds.maxZ - bounds.minZ),
    areas: floor.rooms.flatMap(({ rects }) =>
      rects.map(({ x, z, w, d }) => ({
        minX: toWorld(x),
        maxX: toWorld(x + w),
        minZ: toWorld(z),
        maxZ: toWorld(z + d),
      })),
    ),
  }
}
