import type { AgentPlace, Floor, PlacedObject, PlanSubject } from '@office/contracts'
import { toWorld } from './world.ts'

export interface Spot {
  x: number
  z: number
  /** Radians around y, as Three.js wants them. */
  rotation: number
}

const toRadians = (degrees: number) => (degrees * Math.PI) / 180

export function seatOf(floor: Floor, type: PlanSubject['type'], id: string): PlacedObject | null {
  return floor.objects.find((object) => object.ref?.type === type && object.ref.id === id) ?? null
}

/** Where an agent has to be for a given `place`. Null when the plan has no room for it yet. */
export function spotFor(floor: Floor, agentId: string, place: AgentPlace): Spot | null {
  if (place.kind === 'desk') {
    const seat = seatOf(floor, 'agent', agentId)
    return (
      seat && {
        x: toWorld(seat.position.x),
        z: toWorld(seat.position.z),
        rotation: toRadians(seat.rotation),
      }
    )
  }
  if (place.kind === 'visiting') {
    const seat = seatOf(floor, place.type, place.id)
    if (!seat) return null
    // Beside the person, 1.1 m to their right, turned towards them.
    const facing = toRadians(seat.rotation)
    return {
      x: toWorld(seat.position.x) - Math.cos(facing) * 1.1,
      z: toWorld(seat.position.z) + Math.sin(facing) * 1.1,
      rotation: facing + Math.PI / 2,
    }
  }
  const room = floor.rooms.find((candidate) => candidate.id === place.roomId)
  const rect = room?.rects[0]
  if (!rect) return null
  return { x: toWorld(rect.x + rect.w / 2), z: toWorld(rect.z + rect.d / 2), rotation: 0 }
}
