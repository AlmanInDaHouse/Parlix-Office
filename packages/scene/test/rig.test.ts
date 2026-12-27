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
import { type WorldBounds, worldBounds } from '../src/geometry/world.ts'
import { floorOf, object, room, wall } from './floors.ts'

const office = boundsOf([[0, 0, 22, 15]])
const desktop = { width: 1120, height: 847 }
const phone = { width: 390, height: 420 }
/** From rectangles of floor: x, z, width and depth, in metres. */
function boundsOf(rects: readonly [number, number, number, number][]): WorldBounds {
  const areas = rects.map(([x, z, w, d]) => ({ minX: x, maxX: x + w, minZ: z, maxZ: z + d }))
  const [minX, minZ] = [
    Math.min(...areas.map((area) => area.minX)),
    Math.min(...areas.map((area) => area.minZ)),
  ]
  const [maxX, maxZ] = [
    Math.max(...areas.map((area) => area.maxX)),
    Math.max(...areas.map((area) => area.maxZ)),
  ]
  const center: [number, number] = [(minX + maxX) / 2, (minZ + maxZ) / 2]
  return { center, width: maxX - minX, depth: maxZ - minZ, areas }
}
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

describe('an office with a corner missing', () => {
  const shapes = {
    'an L': boundsOf([
      [0, 0, 30, 8],
      [0, 8, 8, 20],
    ]),
    'a U': boundsOf([
      [0, 0, 8, 26],
      [8, 0, 18, 7],
      [26, 0, 8, 26],
    ]),
    'a square with a yard': boundsOf([
      [0, 0, 36, 6],
      [0, 30, 36, 6],
      [0, 6, 6, 24],
      [30, 6, 6, 24],
    ]),
    'two buildings': boundsOf([
      [0, 0, 10, 8],
      [30, 22, 10, 8],
    ]),
    'a thin L': boundsOf([
      [0, 0, 40, 6],
      [0, 6, 6, 24],
    ]),
    'a thin U': boundsOf([
      [0, 0, 40, 6],
      [0, 6, 6, 24],
      [34, 6, 6, 24],
    ]),
    'two rooms and a hall that is no room': boundsOf([
      [0, 0, 8, 14],
      [22, 0, 8, 14],
    ]),
  }
  const cases = Object.entries(shapes).flatMap(([name, bounds]) =>
    (['isometric', 'top'] as const).flatMap((view) =>
      [{ width: 1440, height: 900 }, phone].map((size) => ({ name, bounds, view, size })),
    ),
  )
  /** How much of the screen is the floor of some room, from 0 to 1. */
  const share = (pose: CameraPose, { bounds, size }: (typeof cases)[number]) => {
    const steps = Array.from({ length: 22 }, (_, i) => (i + 0.5) / 22)
    const seen = steps.flatMap((x) =>
      steps.filter((y) => {
        const point = floorAt(pose, size, x * size.width, y * size.height)
        return bounds.areas.some(
          ({ minX, maxX, minZ, maxZ }) =>
            point.x > minX && point.x < maxX && point.z > minZ && point.z < maxZ,
        )
      }),
    )
    return seen.length / steps.length ** 2
  }

  it.each(cases)('is never lost from view: $name, $view, $size.width', (one) => {
    const { bounds, size, view } = one
    const limits = limitsFor(bounds, size)
    const middle = { x: size.width / 2, y: size.height / 2 }
    for (const closer of [0.5, 0.85, 1, 1.5, 2, 4, 100]) {
      const start = framePose(bounds, size, VIEW_ANGLES[view])
      const near = clampPose(zoomAt(start, size, middle, closer, limits), limits)
      for (let turn = 0; turn < 16; turn++) {
        const [dx, dy] = [Math.cos((turn * Math.PI) / 8), Math.sin((turn * Math.PI) / 8)]
        let pose = near
        // As far as a hand gets without lifting, over and over.
        for (let drag = 0; drag < 12; drag++) {
          pose = clampPose(panBy(pose, dx * size.width * 0.6, dy * size.height * 0.6), limits)
          // From afar a whole building may be this small on a phone. From near, it is a corner of one.
          const least = closer < 2 ? 0.005 : 0.012
          expect(share(pose, one), `${closer}×, hacia ${dx}, ${dy}`).toBeGreaterThan(least)
        }
      }
    }
  })

  it.each(cases)('comes closer to what is under the cursor: $name, $view, $size.width', (one) => {
    const { bounds, size, view } = one
    const limits = limitsFor(bounds, size)
    const whole = framePose(bounds, size, VIEW_ANGLES[view])
    // Like somebody sitting in the middle of each part of the office.
    const seats = bounds.areas.flatMap(({ minX, maxX, minZ, maxZ }) =>
      [0.15, 0.5, 0.85].flatMap((x) =>
        [0.15, 0.5, 0.85].map((z) => ({
          x: minX + (maxX - minX) * x,
          y: 0,
          z: minZ + (maxZ - minZ) * z,
        })),
      ),
    )
    for (const seat of seats) {
      const cursor = project(whole, size, seat)
      let pose = whole
      for (let notch = 0; notch < 14; notch++) {
        pose = clampPose(zoomAt(pose, size, cursor, 1.17, limits), limits)
        const { x, y } = project(pose, size, seat)
        const away = Math.hypot(x - cursor.x, y - cursor.y)
        expect(away, `${seat.x}, ${seat.z}, muesca ${notch + 1}`).toBeLessThan(20)
      }
    }
  })

  it.each(cases)('goes back to the part that is closest: $name, $view, $size.width', (one) => {
    const { bounds, size, view } = one
    const limits = limitsFor(bounds, size)
    const near = { ...framePose(bounds, size, VIEW_ANGLES[view]), zoom: limits.maxZoom }
    const [x0, z0] = [limits.minX, limits.minZ]
    for (let x = x0; x <= limits.maxX; x += bounds.width / 12) {
      for (let z = z0; z <= limits.maxZ; z += bounds.depth / 12) {
        const to = clampPose({ ...near, x, z }, limits)
        const moved = Math.hypot(to.x - x, to.z - z)
        const needed = bounds.areas.map(({ minX, maxX, minZ, maxZ }) =>
          Math.hypot(Math.max(minX - x, 0, x - maxX), Math.max(minZ - z, 0, z - maxZ)),
        )
        expect(moved, `desde ${x}, ${z}`).toBeLessThanOrEqual(Math.min(...needed) + 1e-9)
      }
    }
  })

  it('is every part of every room, every wall and everything that has been placed, in metres', () => {
    const { areas } = worldBounds(
      floorOf({
        rooms: [room('ele', [0, 0, 20, 8], [0, 8, 6, 10]), room('otra', [20, 0, 4, 8])],
        walls: [wall('norte', [40, 2], [30, 2])],
        objects: [object('mesa', 'desk', [50, 7])],
      }),
    )
    expect(areas).toEqual([
      { minX: 0, maxX: 10, minZ: 0, maxZ: 4 },
      { minX: 0, maxX: 3, minZ: 4, maxZ: 9 },
      { minX: 10, maxX: 12, minZ: 0, maxZ: 4 },
      { minX: 15, maxX: 20, minZ: 1, maxZ: 1 },
      { minX: 25, maxX: 25, minZ: 3.5, maxZ: 3.5 },
    ])
  })

  it.each(cases)('is seen whole without a jump at the first touch: $name, $view', (one) => {
    const whole = framePose(one.bounds, one.size, VIEW_ANGLES[one.view])
    const touched = clampPose(whole, limitsFor(one.bounds, one.size))
    expect(touched.x).toBeCloseTo(whole.x, 6)
    expect(touched.z).toBeCloseTo(whole.z, 6)
    expect(touched.zoom).toBeCloseTo(whole.zoom, 6)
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
