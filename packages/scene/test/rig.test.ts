import { describe, expect, it } from 'vitest'
import {
  advance,
  type CameraPose,
  clampPose,
  floorAt,
  framePose,
  grab,
  limitsFor,
  moveTo,
  panBy,
  project,
  type Rig,
  VIEW_ANGLES,
  VIEW_SECONDS,
  zoomAt,
} from '../src/camera/rig.ts'

const office = { center: [11, 7.5] as [number, number], width: 22, depth: 15 }
const desktop = { width: 1120, height: 847 }
const phone = { width: 390, height: 420 }
const degrees = (radians: number) => (radians * 180) / Math.PI
const corners = [0, 22].flatMap((x) => [0, 15].map((z) => ({ x, z })))

describe('the two cameras', () => {
  it('are the ones of the brief: 45° around, 30–35° up, and straight from above', () => {
    expect(degrees(VIEW_ANGLES.isometric.azimuth)).toBeCloseTo(45)
    expect(degrees(VIEW_ANGLES.isometric.elevation)).toBeGreaterThanOrEqual(30)
    expect(degrees(VIEW_ANGLES.isometric.elevation)).toBeLessThanOrEqual(35)
    expect(degrees(VIEW_ANGLES.top.elevation)).toBeCloseTo(90)
  })

  it.each([
    ['isometric', desktop],
    ['isometric', phone],
    ['top', desktop],
    ['top', phone],
  ] as const)('start with the whole office on screen: %s', (view, size) => {
    const pose = framePose(office, size, VIEW_ANGLES[view])
    for (const corner of corners) {
      const { x, y } = project(pose, size, { ...corner, y: 0 })
      expect(x).toBeGreaterThan(0)
      expect(x).toBeLessThan(size.width)
      expect(y).toBeGreaterThan(0)
      expect(y).toBeLessThan(size.height)
    }
  })

  it('draw north up from above, like a plan', () => {
    const pose = framePose(office, desktop, VIEW_ANGLES.top)
    const [north, south] = [0, 15].map((z) => project(pose, desktop, { x: 11, y: 0, z }))
    expect(north?.y).toBeLessThan(south?.y ?? 0)
    expect(north?.x).toBeCloseTo(south?.x ?? 0)
  })
})

describe('moving by hand', () => {
  const pose = framePose(office, desktop, VIEW_ANGLES.isometric)
  const limits = limitsFor(office, desktop)

  it('knows which point of the floor is under a pixel', () => {
    for (const point of [...corners, { x: 3.3, z: 12.1 }]) {
      const { x, y } = project(pose, desktop, { ...point, y: 0 })
      const back = floorAt(pose, desktop, x, y)
      expect(back.x).toBeCloseTo(point.x)
      expect(back.z).toBeCloseTo(point.z)
    }
  })

  it('drags the floor with the finger', () => {
    const before = floorAt(pose, desktop, 400, 300)
    const after = floorAt(panBy(pose, 60, -25), desktop, 460, 275)
    expect(after.x).toBeCloseTo(before.x)
    expect(after.z).toBeCloseTo(before.z)
  })

  it('zooms towards the cursor: what is under it does not move', () => {
    const before = floorAt(pose, desktop, 850, 210)
    const zoomed = zoomAt(pose, desktop, { x: 850, y: 210 }, 1.8, limits)
    const after = floorAt(zoomed, desktop, 850, 210)
    expect(zoomed.zoom).toBeCloseTo(pose.zoom * 1.8)
    expect(after.x).toBeCloseTo(before.x)
    expect(after.z).toBeCloseTo(before.z)
  })

  it.each([
    [1e5, 0],
    [-1e5, 0],
    [0, 1e5],
    [0, -1e5],
    [7e4, -9e4],
  ])('never loses the office, however far it is dragged (%i, %i)', (dx, dy) => {
    const lost = clampPose(panBy(pose, dx, dy), limits)
    const visible = corners
      .concat({ x: 11, z: 7.5 })
      .map((corner) => project(lost, desktop, { ...corner, y: 0 }))
      .filter(({ x, y }) => x > 0 && x < desktop.width && y > 0 && y < desktop.height)
    expect(visible.length).toBeGreaterThan(0)
  })

  it('does not zoom out until it is a dot, nor in until it is a wall', () => {
    const zoom = (factor: number) => zoomAt(pose, desktop, { x: 500, y: 400 }, factor, limits).zoom
    expect(zoom(1e-6)).toBeGreaterThan(pose.zoom * 0.4)
    expect(zoom(1e6)).toBeLessThan(400)
  })
})

describe('moving on its own', () => {
  const start = framePose(office, desktop, VIEW_ANGLES.isometric)
  const still: Rig = { pose: start, move: null }
  const run = (rig: Rig, seconds: number, step = 1 / 60) => {
    let now = rig
    for (let left = seconds; left > 1e-9; left -= step) now = advance(now, Math.min(step, left))
    return now
  }

  it('takes about 600 ms from one view to the other, and arrives exactly', () => {
    expect(VIEW_SECONDS).toBeCloseTo(0.6)
    const rig = moveTo(still, VIEW_ANGLES.top, VIEW_SECONDS)
    expect(run(rig, 0.3).pose.elevation).not.toBeCloseTo(VIEW_ANGLES.top.elevation, 1)
    const arrived = run(rig, 0.61)
    expect(arrived.pose).toEqual({ ...start, ...VIEW_ANGLES.top })
    expect(arrived.move).toBeNull()
  })

  it('never jumps, not even when it is sent back halfway', () => {
    let rig = moveTo(still, VIEW_ANGLES.top, VIEW_SECONDS)
    const seen: number[] = [rig.pose.elevation]
    for (let frame = 0; frame < 80; frame++) {
      if (frame === 17) rig = moveTo(rig, VIEW_ANGLES.isometric, VIEW_SECONDS)
      rig = advance(rig, 1 / 60)
      seen.push(rig.pose.elevation)
    }
    const speeds = seen.slice(1).map((value, i) => value - (seen[i] ?? 0))
    const jolts = speeds.slice(1).map((value, i) => Math.abs(value - (speeds[i] ?? 0)))
    // The whole turn is one radian: a smooth start and finish needs no more than this per frame.
    expect(Math.max(...speeds.map(Math.abs))).toBeLessThan(0.05)
    expect(Math.max(...jolts)).toBeLessThan(0.008)
    expect(seen.at(-1)).toBeCloseTo(VIEW_ANGLES.isometric.elevation)
  })

  it('obeys the hand at once while it is still turning', () => {
    const turning = run(moveTo(still, VIEW_ANGLES.top, VIEW_SECONDS), 0.2)
    const held = grab(turning, { x: 4, z: 5, zoom: 80 })
    expect(held.pose).toMatchObject({ x: 4, z: 5, zoom: 80, azimuth: turning.pose.azimuth })
    const end = run(held, 0.6).pose
    expect(end).toMatchObject<Partial<CameraPose>>({ x: 4, z: 5, ...VIEW_ANGLES.top })
    expect(end.zoom).toBeCloseTo(80)
  })

  it('is there at once when there is no time to move', () => {
    expect(moveTo(still, { x: 3 }, 0)).toEqual({ pose: { ...start, x: 3 }, move: null })
  })
})
