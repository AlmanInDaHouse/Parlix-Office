import { type Floor, roomAt, TILE_METERS } from '@office/contracts'
import { type CameraPose, floorAt } from '../camera/rig.ts'
import type { Footprint } from '../geometry/footprint.ts'
import { towards } from '../light/SkyDome.ts'
import type { SceneSelection } from '../types.ts'

/** A figure as something to press: where it is and how high it gets. */
export interface FigureBox {
  type: 'agent' | 'person'
  id: string
  x: number
  z: number
  top: number
}

export interface Pressable {
  floor: Floor
  footprints: readonly Footprint[]
  figures: readonly FigureBox[]
}

const BODY = 0.25
/** A figure is never harder to press than this, in pixels to each side. */
const FINGER = 14
/** Whoever sits at a desk is behind it: a figure wins over what is just a little in front. */
const BEHIND = 0.25

/** What is under a pixel, as whoever presses it would say. Null outside the building. */
export function pick(
  pose: CameraPose,
  size: { width: number; height: number },
  { x, y }: { x: number; y: number },
  { floor, footprints, figures }: Pressable,
): SceneSelection | null {
  const at = floorAt(pose, size, x, y)
  const ray: Ray = { x: at.x, z: at.z, towards: towards(pose) }
  let best: { near: number; found: SceneSelection } | null = null
  const consider = (near: number | null, found: SceneSelection) => {
    if (near !== null && (!best || near > best.near)) best = { near, found }
  }

  for (const { object, ...box } of footprints) {
    const { ref } = object
    consider(
      hit(ray, box),
      ref?.type === 'device' ? { type: 'device', id: ref.id } : { type: 'object', id: object.id },
    )
  }
  const body = (grow: number) => {
    for (const { type, id, x, z, top } of figures) {
      const side = 2 * (BODY + grow)
      const near = hit(ray, { x, z, rotation: 0, w: side, d: side, bottom: 0, top: top + grow })
      consider(near === null ? null : near + BEHIND, { type, id })
    }
  }
  body(0)
  if (best) return (best as { found: SceneSelection }).found
  // Nothing exactly there: maybe the finger was aiming at a figure that is too small.
  body(Math.max(0, FINGER / pose.zoom - BODY))
  if (best) return (best as { found: SceneSelection }).found
  const room = roomAt(floor, at.x / TILE_METERS, at.z / TILE_METERS)
  return room && { type: 'room', id: room.id }
}

/** From a point of the floor towards the camera. */
export interface Ray {
  x: number
  z: number
  towards: readonly [number, number, number]
}

type Box = Pick<Footprint, 'x' | 'z' | 'rotation' | 'w' | 'd' | 'bottom' | 'top'>

/** How close to the camera a ray leaves a turned box, or null if it does not touch it. */
export function hit({ x, z, towards }: Ray, box: Box): number | null {
  const [sin, cos] = [Math.sin(box.rotation), Math.cos(box.rotation)]
  const [dx, dz] = [x - box.x, z - box.z]
  const [ux, uy, uz] = towards
  let [enter, leave] = [0, Number.POSITIVE_INFINITY]
  for (const [start, speed, low, high] of [
    [dx * cos - dz * sin, ux * cos - uz * sin, -box.w / 2, box.w / 2],
    [dx * sin + dz * cos, ux * sin + uz * cos, -box.d / 2, box.d / 2],
    [0, uy, box.bottom, box.top],
  ] as const) {
    if (Math.abs(speed) < 1e-9) {
      if (start < low || start > high) return null
      continue
    }
    const [a, b] = [(low - start) / speed, (high - start) / speed]
    enter = Math.max(enter, Math.min(a, b))
    leave = Math.min(leave, Math.max(a, b))
  }
  return leave >= enter ? leave : null
}
