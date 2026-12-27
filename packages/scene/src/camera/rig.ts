import type { Area, FloorPoint, WorldBounds } from '../geometry/world.ts'

/**
 * The camera as plain numbers: where it looks, from which side and how close. Everything that moves
 * it (hand, keyboard, buttons) goes through here, and `CameraRig` only copies the result to Three.
 */
export interface CameraPose {
  /** The point of the floor in the middle of the screen, in metres. */
  x: number
  z: number
  /** Pixels per metre. */
  zoom: number
  /** Which side it looks from: 0 is the south (+z), and it grows towards the east (+x). */
  azimuth: number
  /** Angle over the floor: π/2 looks straight down. */
  elevation: number
}

export type CameraAngles = Pick<CameraPose, 'azimuth' | 'elevation'>

export const VIEW_ANGLES: Record<'isometric' | 'top', CameraAngles> = {
  isometric: { azimuth: Math.PI / 4, elevation: (33 * Math.PI) / 180 },
  top: { azimuth: 0, elevation: Math.PI / 2 },
}
export const VIEW_SECONDS = 0.6

interface Size {
  width: number
  height: number
}

/** Room for the figures that stand up at the back and for the bubbles over them. */
const HEADROOM_METERS = 2.2
const MARGIN = 0.88

/** Three's axes for a camera with these angles: to the right and upwards on the screen. */
function axes({ azimuth, elevation }: CameraAngles) {
  const [sin, cos] = [Math.sin(azimuth), Math.cos(azimuth)]
  const tilt = Math.sin(elevation)
  return { sin, cos, tilt, lift: Math.cos(elevation) }
}

/** From metres to pixels of the canvas. */
export function project(
  pose: CameraPose,
  size: Size,
  point: { x: number; y: number; z: number },
): { x: number; y: number } {
  const { sin, cos, tilt, lift } = axes(pose)
  const [dx, dz] = [point.x - pose.x, point.z - pose.z]
  return {
    x: size.width / 2 + (dx * cos - dz * sin) * pose.zoom,
    y: size.height / 2 + ((dx * sin + dz * cos) * tilt - point.y * lift) * pose.zoom,
  }
}

/** The point of the floor under a pixel of the canvas. */
export function floorAt(pose: CameraPose, size: Size, px: number, py: number): FloorPoint {
  const { sin, cos, tilt } = axes(pose)
  const across = (px - size.width / 2) / pose.zoom
  const towards = (py - size.height / 2) / pose.zoom / tilt
  return {
    x: pose.x + across * cos + towards * sin,
    z: pose.z - across * sin + towards * cos,
  }
}

/** The pose that shows the whole building, whatever the shape of the screen. */
export function framePose(bounds: WorldBounds, size: Size, angles: CameraAngles): CameraPose {
  const { sin, cos, tilt, lift } = axes(angles)
  const { width, depth, center } = bounds
  const across = width * Math.abs(cos) + depth * Math.abs(sin)
  const upwards = (width * Math.abs(sin) + depth * Math.abs(cos)) * tilt + HEADROOM_METERS * lift
  const zoom = Math.min(size.width / across, size.height / upwards) * MARGIN
  // The headroom is above the building: looking a little further back leaves it in the middle.
  const back = (HEADROOM_METERS * lift) / tilt / 2
  return {
    x: center[0] - back * sin,
    z: center[1] - back * cos,
    zoom,
    ...angles,
  }
}

export interface CameraLimits extends Area {
  minZoom: number
  maxZoom: number
  areas: readonly Area[]
  /** Divided by the zoom twice, the metres that the middle of the screen can be away from a room. */
  reach: number
}

/** Of half of the short side of the screen, how far a room can be from the middle with all in view. */
const ASTRAY = 0.9

/**
 * The middle of the screen never leaves the building: that is what keeps it from getting lost. An
 * empty corner counts as inside only from afar, where the rooms around it are still in the picture.
 */
export function limitsFor(bounds: WorldBounds, size: Size): CameraLimits {
  const fit = framePose(bounds, size, VIEW_ANGLES.isometric).zoom
  const [x, z] = bounds.center
  return {
    minZoom: fit * 0.6,
    maxZoom: Math.max(fit * 1.5, 220),
    minX: x - bounds.width / 2,
    maxX: x + bounds.width / 2,
    minZ: z - bounds.depth / 2,
    maxZ: z + bounds.depth / 2,
    areas: bounds.areas,
    reach: (ASTRAY * Math.min(size.width, size.height) * fit) / 2,
  }
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

const inside = ({ x, z }: FloorPoint, area: Area): FloorPoint => ({
  x: clamp(x, area.minX, area.maxX),
  z: clamp(z, area.minZ, area.maxZ),
})

export function clampPose(pose: CameraPose, limits: CameraLimits): CameraPose {
  const zoom = clamp(pose.zoom, limits.minZoom, limits.maxZoom)
  const place = inside(pose, limits)
  return { ...pose, ...nearRooms(place, limits.areas, limits.reach / zoom ** 2), zoom }
}

function nearRooms(point: FloorPoint, areas: readonly Area[], meters: number): FloorPoint {
  let [nearest, distance] = [point, Number.POSITIVE_INFINITY]
  for (const area of areas) {
    const candidate = inside(point, area)
    const away = Math.hypot(point.x - candidate.x, point.z - candidate.z)
    if (away < distance) [nearest, distance] = [candidate, away]
  }
  // Without any room there is nothing to stay close to.
  if (distance <= meters || areas.length === 0) return point
  const share = meters / distance
  return {
    x: nearest.x + (point.x - nearest.x) * share,
    z: nearest.z + (point.z - nearest.z) * share,
  }
}

/** Moves the floor as many pixels as the finger that drags it. */
export function panBy(pose: CameraPose, dx: number, dy: number): CameraPose {
  const { x, z } = floorAt(pose, { width: 0, height: 0 }, -dx, -dy)
  return { ...pose, x, z }
}

/** Closer or further, leaving still the point of the floor under the cursor. */
export function zoomAt(
  pose: CameraPose,
  size: Size,
  cursor: { x: number; y: number },
  factor: number,
  limits: CameraLimits,
): CameraPose {
  const zoomed = { ...pose, zoom: clamp(pose.zoom * factor, limits.minZoom, limits.maxZoom) }
  const before = floorAt(pose, size, cursor.x, cursor.y)
  const after = floorAt(zoomed, size, cursor.x, cursor.y)
  return { ...zoomed, x: pose.x + before.x - after.x, z: pose.z + before.z - after.z }
}

type Axis = keyof CameraPose
interface Track {
  from: number
  to: number
  /** Per second, at the start: what was already moving goes on from the speed it had. */
  velocity: number
  elapsed: number
  seconds: number
}

/** A pose and what is still moving in it, axis by axis: turning and panning do not wait in line. */
export interface Rig {
  pose: CameraPose
  move: Partial<Record<Axis, Track>> | null
}

const AXES: readonly Axis[] = ['x', 'z', 'zoom', 'azimuth', 'elevation']

/** Twice as close should feel the same from anywhere, so zoom moves along its logarithm. */
const toTrack = (axis: Axis, value: number) => (axis === 'zoom' ? Math.log(value) : value)
const fromTrack = (axis: Axis, value: number) => (axis === 'zoom' ? Math.exp(value) : value)

/** A cubic that starts at the given speed and ends still. */
function curve({ from, to, velocity, elapsed, seconds }: Track) {
  const t = Math.min(1, elapsed / seconds)
  const push = velocity * seconds
  const gap = from - to
  return {
    value: to + gap * (2 * t ** 3 - 3 * t ** 2 + 1) + push * (t ** 3 - 2 * t ** 2 + t),
    speed: (gap * (6 * t ** 2 - 6 * t) + push * (3 * t ** 2 - 4 * t + 1)) / seconds,
  }
}

export function moveTo(rig: Rig, target: Partial<CameraPose>, seconds: number): Rig {
  if (seconds <= 0) {
    return { pose: { ...rig.pose, ...target }, move: without(rig.move, Object.keys(target)) }
  }
  const move = { ...rig.move }
  for (const axis of AXES) {
    const to = target[axis]
    if (to === undefined) continue
    const running = move[axis]
    move[axis] = {
      from: toTrack(axis, rig.pose[axis]),
      to: toTrack(axis, to),
      velocity: running ? curve(running).speed : 0,
      elapsed: 0,
      seconds,
    }
  }
  return { pose: rig.pose, move }
}

/** Where it will be when it stops. */
export function destinationOf({ pose, move }: Rig): CameraPose {
  const end = { ...pose }
  for (const axis of AXES) {
    const track = move?.[axis]
    if (track) end[axis] = fromTrack(axis, track.to)
  }
  return end
}

/** It ends somewhere else: what was moving goes on, without a jump and in the time that it had left. */
export function redirect(rig: Rig, end: CameraPose): Rig {
  return AXES.reduce((now, axis) => {
    const track = rig.move?.[axis]
    return moveTo(now, { [axis]: end[axis] }, track ? track.seconds - track.elapsed : 0)
  }, rig)
}

/** The hand is in charge: the place and the zoom are its own, and the turn goes on by itself. */
export function grab(rig: Rig, place: Pick<CameraPose, 'x' | 'z' | 'zoom'>): Rig {
  const { x, z, zoom } = place
  return { pose: { ...rig.pose, x, z, zoom }, move: without(rig.move, ['x', 'z', 'zoom']) }
}

export function advance(rig: Rig, seconds: number): Rig {
  if (!rig.move) return rig
  const pose = { ...rig.pose }
  const move: Rig['move'] = {}
  for (const axis of AXES) {
    const track = rig.move[axis]
    if (!track) continue
    const next = { ...track, elapsed: track.elapsed + seconds }
    const done = next.elapsed >= next.seconds
    pose[axis] = fromTrack(axis, done ? next.to : curve(next).value)
    if (!done) move[axis] = next
  }
  return { pose, move: Object.keys(move).length > 0 ? move : null }
}

function without(move: Rig['move'], axes: readonly string[]): Rig['move'] {
  const kept = Object.entries(move ?? {}).filter(([axis]) => !axes.includes(axis))
  return kept.length > 0 ? Object.fromEntries(kept) : null
}
