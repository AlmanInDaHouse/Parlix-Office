import {
  advance,
  type CameraLimits,
  type CameraPose,
  clampPose,
  destinationOf,
  framePose,
  grab,
  limitsFor,
  moveTo,
  panBy,
  type Rig,
  redirect,
  VIEW_ANGLES,
  VIEW_SECONDS,
  zoomAt,
} from './camera/rig.ts'
import type { WorldBounds } from './geometry/world.ts'

/** Drawn frames, for the tests that check that an office where nothing happens draws none. */
export const sceneStats = { frames: 0, calls: 0, triangles: 0 }

const LONGEST_STEP = 0.1

/**
 * What the parts of one scene share without going through React: the camera, the clock and whether
 * anything is still moving. There is one per `OfficeScene`.
 */
export class Stage {
  rig: Rig = { pose: { x: 0, z: 0, zoom: 40, ...VIEW_ANGLES.isometric }, move: null }
  size = { width: 1, height: 1 }
  view: 'isometric' | 'top' = 'isometric'
  still = false
  /** How fast the office lives, next to a clock on the wall. */
  speed = 1
  /** Seconds since the last frame, already safe to use: a long rest does not make things jump. */
  step = 0
  /** Asks Fiber for one more frame. */
  wake: () => void = () => {}
  /** The same, when what has changed also casts a shadow. */
  castShadows: () => void = () => {}

  /** Called at the end of every frame, with everything in its place: what floats over the canvas. */
  readonly onDraw = new Set<() => void>()

  #bounds: WorldBounds = { center: [0, 0], width: 10, depth: 10, areas: [] }
  #limits: CameraLimits = limitsFor(this.#bounds, this.size)
  /** Showing the whole office, untouched: then it follows the size of the window. */
  #isFramed = true
  /** It has a size already. Whatever it was asked for before that is just how it opens. */
  #isOpen = false
  #isRunning = false
  #fit = 40

  /** What was halfway stays there, and nobody has to ask for another frame because of it. */
  get isPaused() {
    return this.speed === 0
  }

  /** Seconds that have gone by in the office. The camera is of whoever is looking: it uses `step`. */
  get life() {
    return this.step * this.speed
  }

  setPace({ still, speed }: { still: boolean; speed: number }) {
    this.still = still
    this.speed = speed
    this.wake()
  }

  /** Called by whoever is still moving during a frame, so that there is another one. */
  keepGoing() {
    this.#isRunning = true
    this.wake()
  }

  tick(delta: number) {
    this.step = this.#isRunning ? Math.min(delta, LONGEST_STEP) : 1 / 60
    this.#isRunning = false
    this.rig = advance(this.rig, this.still ? VIEW_SECONDS : this.step)
    if (this.rig.move) this.keepGoing()
  }

  resize(size: { width: number; height: number }, bounds: WorldBounds) {
    this.size = size
    this.#bounds = bounds
    this.#limits = limitsFor(bounds, size)
    this.#fit = framePose(bounds, size, VIEW_ANGLES.isometric).zoom
    const end = this.#isFramed
      ? framePose(bounds, size, VIEW_ANGLES[this.view])
      : clampPose(destinationOf(this.rig), this.#limits)
    this.rig = this.#isOpen ? redirect(this.rig, end) : { pose: end, move: null }
    this.#isOpen = true
    this.wake()
  }

  look(view: 'isometric' | 'top') {
    if (view === this.view) return
    this.view = view
    const target = this.#isFramed
      ? framePose(this.#bounds, this.size, VIEW_ANGLES[view])
      : VIEW_ANGLES[view]
    this.#go(target, VIEW_SECONDS)
  }

  /** How close it is, next to seeing the whole office: 1 is all of it, 2 is twice as close. */
  get closeness() {
    return this.rig.pose.zoom / this.#fit
  }

  /** The whole office again. */
  frame() {
    this.#isFramed = true
    this.#go(framePose(this.#bounds, this.size, VIEW_ANGLES[this.view]), VIEW_SECONDS)
  }

  /** Brings a point to the middle, close enough to see `meters` around it. */
  goTo(point: { x: number; z: number }, meters: number) {
    const fits = Math.min(this.size.width, this.size.height * 1.5) / meters
    const wanted = { ...this.rig.pose, ...point, zoom: Math.max(this.rig.pose.zoom, fits) }
    const { x, z, zoom } = clampPose(wanted, this.#limits)
    this.#leave()
    this.#go({ x, z, zoom }, VIEW_SECONDS)
  }

  drag(dx: number, dy: number) {
    this.#hold(panBy(this.rig.pose, dx, dy))
  }

  zoom(at: { x: number; y: number }, factor: number) {
    this.#hold(zoomAt(this.rig.pose, this.size, at, factor, this.#limits))
  }

  /** The same with the keyboard: a short glide instead of a jump. */
  nudge(change: { dx?: number; dy?: number; factor?: number }) {
    const { dx = 0, dy = 0, factor = 1 } = change
    const middle = { x: this.size.width / 2, y: this.size.height / 2 }
    // From where it will stop: pressing a key twice moves twice as far.
    const panned = panBy(destinationOf(this.rig), -dx, -dy)
    const { x, z, zoom } = clampPose(
      zoomAt(panned, this.size, middle, factor, this.#limits),
      this.#limits,
    )
    this.#leave()
    this.#go({ x, z, zoom }, 0.18)
  }

  #go(target: Partial<CameraPose>, seconds: number) {
    this.rig = moveTo(this.rig, target, this.still ? 0 : seconds)
    this.wake()
  }

  #hold(pose: CameraPose) {
    this.#leave()
    this.rig = grab(this.rig, clampPose(pose, this.#limits))
    this.wake()
  }

  #leave() {
    this.#isFramed = false
  }
}
