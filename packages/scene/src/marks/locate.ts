import type { Floor } from '@office/contracts'
import { type Actor, type Crowd, topOf } from '../figures/Crowd.ts'
import type { Footprint } from '../geometry/footprint.ts'
import { type FloorPoint, toWorld } from '../geometry/world.ts'
import type { SceneSelection } from '../types.ts'

/** What stays where the plan says. */
export type Fixed =
  { kind: 'object'; footprint: Footprint } | { kind: 'room'; room: Floor['rooms'][number] }
/** Something of the office that can be pointed at, found in what is on screen. */
export type Found = Fixed | { kind: 'figure'; actor: Actor }

export function find(
  selection: SceneSelection,
  floor: Floor,
  footprints: readonly Footprint[],
  crowd: Crowd,
): Found | null {
  const { type, id } = selection
  if (type === 'agent' || type === 'person') {
    const actor = crowd.actors.get(`${type}:${id}`)
    return actor ? { kind: 'figure', actor } : null
  }
  return findFixed(selection, floor, footprints)
}

export function findFixed(
  { type, id }: SceneSelection,
  floor: Floor,
  footprints: readonly Footprint[],
): Fixed | null {
  if (type === 'room') {
    const room = floor.rooms.find((candidate) => candidate.id === id)
    return room ? { kind: 'room', room } : null
  }
  const footprint = footprints.find(({ object }) =>
    type === 'device' ? object.ref?.type === 'device' && object.ref.id === id : object.id === id,
  )
  return footprint ? { kind: 'object', footprint } : null
}

/** The middle of the biggest part of a room: the middle of an L can be outside of it. */
export function middleOf(room: Floor['rooms'][number]): FloorPoint & { meters: number } {
  const [first] = [...room.rects].sort((a, b) => b.w * b.d - a.w * a.d)
  if (!first) return { x: 0, z: 0, meters: 5 }
  const { x, z, w, d } = first
  return { x: toWorld(x + w / 2), z: toWorld(z + d / 2), meters: toWorld(w + d) }
}

/** Where to look to see it, and how many metres around it. */
export function viewOf(found: Found): FloorPoint & { meters: number } {
  if (found.kind === 'room') {
    const { x, z, meters } = middleOf(found.room)
    return { x, z, meters: meters + 1.5 }
  }
  // Somebody who is walking is looked for where they are going.
  if (found.kind === 'figure') return { x: found.actor.goal.x, z: found.actor.goal.z, meters: 8 }
  const { x, z, w, d } = found.footprint
  return { x, z, meters: 6 + w + d }
}

/** The point that a name or a signal goes to: the head of somebody, the top of something. */
export function topPointOf(found: Found): { x: number; y: number; z: number } {
  if (found.kind === 'room') return { ...middleOf(found.room), y: 0.3 }
  if (found.kind === 'figure') {
    return { x: found.actor.x, y: topOf(found.actor), z: found.actor.z }
  }
  const { x, z, top } = found.footprint
  return { x, y: top, z }
}
