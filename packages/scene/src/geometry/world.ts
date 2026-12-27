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
  /** Where there is something to see: an L leaves a corner of that rectangle empty. */
  areas: readonly Area[]
}

/** The rectangle between two points of the plan, or the line, or the point, if that is what it is. */
const between = (a: FloorPoint, b: FloorPoint): Area => ({
  minX: toWorld(Math.min(a.x, b.x)),
  maxX: toWorld(Math.max(a.x, b.x)),
  minZ: toWorld(Math.min(a.z, b.z)),
  maxZ: toWorld(Math.max(a.z, b.z)),
})

export function worldBounds(floor: Floor): WorldBounds {
  const bounds = floorBounds(floor) ?? { minX: -10, minZ: -10, maxX: 10, maxZ: 10 }
  return {
    center: [toWorld((bounds.minX + bounds.maxX) / 2), toWorld((bounds.minZ + bounds.maxZ) / 2)],
    width: toWorld(bounds.maxX - bounds.minX),
    depth: toWorld(bounds.maxZ - bounds.minZ),
    // A plan that is being drawn may have walls and desks before it has any room.
    areas: [
      ...floor.rooms.flatMap(({ rects }) =>
        rects.map(({ x, z, w, d }) => between({ x, z }, { x: x + w, z: z + d })),
      ),
      ...floor.walls.map(({ a, b }) => between(a, b)),
      ...floor.objects.map(({ position }) => between(position, position)),
    ],
  }
}
