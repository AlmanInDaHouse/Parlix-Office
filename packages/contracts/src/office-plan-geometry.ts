import { TILE_METERS } from './common.ts'
import type { Floor, GridRect, Room, Wall } from './office-plan.ts'

export const tilesToMeters = (tiles: number) => tiles * TILE_METERS
export const metersToTiles = (meters: number) => meters / TILE_METERS

export function wallLengthMeters(wall: Pick<Wall, 'a' | 'b'>) {
  return tilesToMeters(Math.hypot(wall.b.x - wall.a.x, wall.b.z - wall.a.z))
}

export function rectsOverlap(a: GridRect, b: GridRect) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.z < b.z + b.d && b.z < a.z + a.d
}

/** True when they overlap or share a stretch of edge. Touching at a corner does not count. */
export function rectsConnect(a: GridRect, b: GridRect) {
  const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const overlapZ = Math.min(a.z + a.d, b.z + b.d) - Math.max(a.z, b.z)
  return (overlapX > 0 && overlapZ >= 0) || (overlapX >= 0 && overlapZ > 0)
}

export function rectContains(rect: GridRect, x: number, z: number) {
  return x >= rect.x && x < rect.x + rect.w && z >= rect.z && z < rect.z + rect.d
}

export function roomContains(room: Pick<Room, 'rects'>, x: number, z: number) {
  return room.rects.some((rect) => rectContains(rect, x, z))
}

/** The room under a point of the floor, or null in a corridor or outside. */
export function roomAt(floor: Pick<Floor, 'rooms'>, x: number, z: number): Room | null {
  return floor.rooms.find((room) => roomContains(room, x, z)) ?? null
}

/** Area in square metres. Overlapping rectangles of the same room count once. */
export function roomAreaSquareMeters(room: Pick<Room, 'rects'>) {
  const cells = new Set<string>()
  for (const rect of room.rects) {
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      for (let z = rect.z; z < rect.z + rect.d; z++) cells.add(`${x},${z}`)
    }
  }
  return cells.size * TILE_METERS * TILE_METERS
}

export interface GridBounds {
  minX: number
  minZ: number
  maxX: number
  maxZ: number
}

/** Bounding box of everything built on a floor, in tiles. Null when the floor is empty. */
export function floorBounds(floor: Pick<Floor, 'rooms' | 'walls' | 'objects'>): GridBounds | null {
  const xs: number[] = []
  const zs: number[] = []
  for (const room of floor.rooms) {
    for (const rect of room.rects) {
      xs.push(rect.x, rect.x + rect.w)
      zs.push(rect.z, rect.z + rect.d)
    }
  }
  for (const wall of floor.walls) {
    xs.push(wall.a.x, wall.b.x)
    zs.push(wall.a.z, wall.b.z)
  }
  for (const object of floor.objects) {
    xs.push(object.position.x)
    zs.push(object.position.z)
  }
  if (xs.length === 0) return null
  return {
    minX: Math.min(...xs),
    minZ: Math.min(...zs),
    maxX: Math.max(...xs),
    maxZ: Math.max(...zs),
  }
}
