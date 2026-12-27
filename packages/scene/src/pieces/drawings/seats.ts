import { CatmullRomCurve3, Vector3 } from 'three'
import type { PaintName } from '../../materials/paints.ts'
import { type Flat, outline, pad, rounded, sheet } from '../bodies.ts'
import { type Draw, Sketch } from '../sketch.ts'

const CLOTH = { color: '#7c8a8b', tint: true }
const FLAT = [-Math.PI / 2, 0, 0] as const
const BOTH = [-1, 1] as const

/** Five feet on castors, and the column that goes up from them. One points just to +x. */
function star(sketch: Sketch, reach: number, column: number, paint: PaintName) {
  for (let i = 0; i < 5; i++) {
    const turn = ((i + 0.25) / 5) * 2 * Math.PI
    const [sin, cos] = [Math.sin(turn), Math.cos(turn)]
    const tip = reach - 0.027
    sketch
      .of(paint)
      .pipe(
        [
          [sin * 0.02, 0.105, cos * 0.02],
          [sin * tip, 0.066, cos * tip],
        ],
        [0.024, 0.014],
        { sides: 6 },
      )
      .of('dark')
      .ball([sin * tip, 0.028, cos * tip], [0.027, 0.028, 0.027])
  }
  return sketch
    .of(paint)
    .tube([0, 0.095, 0], 0.036, 0.05)
    .of('metal')
    .tube([0, (0.1 + column) / 2, 0], 0.017, column - 0.1)
}

/** A seat that lets the legs fall in front, and a back that holds from the kidneys to the shoulders. */
export const officeChair: Draw = ({ size: { w, h }, seat }) => {
  const top = seat ?? 0.47
  const sketch = star(new Sketch(), w / 2, top - 0.09, 'dark')
    .of('dark')
    .box([0, top - 0.092, -0.01], [0.2, 0.035, 0.24])
    .pipe(
      [
        [0, top - 0.095, -0.1],
        [0, top - 0.095, -0.285],
        [0, top + 0.28, -0.288],
      ],
      0.019,
      { bend: 0.09 },
    )
  for (const side of BOTH) {
    sketch
      .pipe(
        [
          [side * 0.12, top - 0.092, 0],
          [side * 0.288, top - 0.092, 0],
          [side * 0.288, top + 0.18, 0.01],
        ],
        0.014,
        { bend: 0.05, sides: 6 },
      )
      .cushion([side * 0.288, top + 0.19, 0.02], [0.06, 0.028, 0.25], 0.012)
  }
  const back = h - top - 0.07
  return sketch
    .of('fabric', CLOTH)
    .shape(
      pad(0.5, 0.49, 0.095, {
        bow: (x, y) => 0.012 * x * x - 0.035 * Math.max(0, -y - 0.35) ** 2 * 2.4,
        roundness: 0.22,
        parts: 7,
      }),
      [0, top - 0.04, 0.02],
      { turn: FLAT },
    )
    .shape(
      pad(0.46, back, 0.055, {
        bow: (x, y) => 0.055 * x * x + 0.02 * Math.cos((y + 0.45) * 2.2),
        taper: (y) => 1 - 0.13 * Math.max(0, y),
        roundness: 0.3,
        parts: 7,
      }),
      [0, h - back / 2 - 0.004, -0.255],
      { turn: [-0.09, 0, 0] },
    )
}

/** Leather in bands between two bars of metal, which are also what holds the arms. */
export const executiveChair: Draw = ({ size: { w, h }, seat }) => {
  const top = seat ?? 0.48
  const leather = { color: '#5b4a3e', tint: true }
  const sketch = star(new Sketch(), w / 2, top - 0.07, 'metal')
    .of('dark')
    .box([0, top - 0.075, 0], [0.24, 0.03, 0.26])
  sketch.of('metal')
  for (const side of BOTH) {
    const x = side * 0.262
    sketch
      .pipe(
        [
          [x, top - 0.055, 0.27],
          [x, top - 0.045, -0.225],
          [x, h - 0.01, -0.335],
        ],
        0.013,
        { bend: 0.09, sides: 6 },
      )
      .pipe(
        [
          [x, top - 0.05, 0.17],
          [side * (w / 2 - 0.02), top + 0.02, 0.17],
          [side * (w / 2 - 0.02), top + 0.2, 0.15],
          [side * (w / 2 - 0.02), top + 0.215, -0.2],
          [x, top + 0.2, -0.262],
        ],
        0.011,
        { bend: 0.05, sides: 6 },
      )
  }
  sketch.box([0, top - 0.05, 0.1], [0.53, 0.014, 0.03])
  sketch.of('leather', leather)
  for (const side of BOTH) {
    sketch.cushion([side * (w / 2 - 0.02), top + 0.22, -0.02], [0.05, 0.026, 0.26], 0.011)
  }
  const band = { roundness: 0.06, firmness: 5 }
  for (const z of [0.155, -0.075]) {
    sketch.shape(pad(0.53, 0.235, 0.085, band), [0, top - 0.024, z], { turn: FLAT })
  }
  const bands = 4
  const [low, high] = [top + 0.05, h]
  const tall = (high - low) / bands
  for (let i = 0; i < bands; i++) {
    const y = low + tall * (i + 0.5)
    const lean = (y - top) / (h - top)
    sketch.shape(pad(0.53, tall + 0.008, 0.07, band), [0, y, -0.205 - 0.115 * lean], {
      turn: [-0.15, 0, 0],
    })
  }
  return sketch
}

/** The seat and the back in one piece, on four thin legs. */
export const meetingChair: Draw = ({ size: { w, h }, seat }) => {
  const top = seat ?? 0.46
  const foot = w / 2 - 0.013
  const sketch = new Sketch().of('steel')
  for (const side of BOTH) {
    for (const end of BOTH) {
      sketch.pipe(
        [
          [side * 0.13, top - 0.035, end * 0.12],
          [side * 0.19, top - 0.035, end * 0.17],
          [side * foot, 0, end * foot],
        ],
        [0.011, 0.009],
        { bend: 0.03, sides: 6 },
      )
    }
  }
  // Cut through the middle, from the knees to the shoulders.
  const profile = new CatmullRomCurve3(
    [
      [top - 0.028, 0.245],
      [top - 0.004, 0.13],
      [top - 0.012, -0.06],
      [top + 0.02, -0.175],
      [top + 0.13, -0.222],
      [h - 0.01, -0.262],
    ].map(([y = 0, z = 0]) => new Vector3(0, y, z)),
  )
  const shell = sheet(
    (u, v) => {
      const { x, y } = rounded(2 * u - 1, 2 * v - 1, 0.36)
      const at = profile.getPoint((1 + y) / 2)
      const along = profile.getTangent((1 + y) / 2)
      // The sides come towards whoever sits: up from the seat, forwards from the back.
      const lift = 0.045 * x * x
      return [x * 0.245, at.y - along.z * lift, at.z + along.y * lift]
    },
    (u, v) => 0.026 * Math.sqrt(1 - rounded(2 * u - 1, 2 * v - 1, 0.36).rim ** 12),
    { across: 8, along: 14, isRounded: true },
  )
  return sketch.of('fabric', CLOTH).shape(shell)
}

export const highStool: Draw = ({ size: { w, h }, seat }) => {
  const top = seat ?? 0.75
  const ring = 0.15
  return new Sketch()
    .of('steel')
    .lathe([
      [0, 0],
      [w / 2 - 0.006, 0],
      [w / 2 - 0.006, 0.008],
      [w / 2 - 0.05, 0.02],
      [0.05, 0.034],
      [0.026, 0.07],
      [0.02, 0.2],
      [0.02, top - 0.05],
      [0, top - 0.05],
    ])
    .pipe(
      [
        [-ring, 0.29, -ring],
        [ring, 0.29, -ring],
        [ring, 0.29, ring],
        [-ring, 0.29, ring],
      ],
      0.01,
      { bend: ring, isClosed: true, sides: 6 },
    )
    .box([0, 0.29, 0], [2 * ring, 0.012, 0.016])
    .box([0, 0.29, 0], [0.016, 0.012, 2 * ring])
    .of('fabric', CLOTH)
    .lathe([
      [0, top - 0.055],
      [0.15, top - 0.055],
      [0.176, top - 0.035],
      [0.18, top - 0.005],
      [0.165, h - 0.008],
      [0.12, h],
      [0, h - 0.004],
    ])
}

/** A back that turns round and becomes the arms, lower towards the front. */
export const loungeChair: Draw = ({ size: { w, d, h }, seat }) => {
  const top = seat ?? 0.42
  const [thick, low, arm] = [0.115, 0.17, 0.57]
  const side = w / 2 - thick / 2 - 0.004
  const front = d / 2 - 0.004
  const path = walk([
    [-side, front],
    [-side, -side, 0.27],
    [side, -side, 0.27],
    [side, front],
  ])
  const edge = thick / 2
  const heightAt = (z: number) => arm + (h - arm) * ease((0.18 - z) / 0.4)
  const near = ROUND.map((share) => (share * edge) / path.length)
  const last = edge / path.length
  const shell = sheet(
    (u, v) => {
      const [x, z] = path.at(u)
      const narrow = 1 - 0.03 * (1 - v)
      return [x * narrow, low + (heightAt(z) - low) * v, z > 0 ? z : z * narrow]
    },
    (u, v) => {
      const end = Math.min(u, 1 - u) * path.length
      const rise = (1 - v) * (heightAt(path.at(u)[1]) - low)
      return thick * roundOff(end, edge) * roundOff(rise, edge)
    },
    {
      across: [
        ...near,
        ...Array.from({ length: 21 }, (_, i) => last + ((i + 1) / 22) * (1 - 2 * last)),
        ...near.map((share) => 1 - share).reverse(),
      ],
      along: [0, 0.45, ...ROUND.map((share) => 1 - share * 0.12).reverse()],
    },
  )
  const sketch = new Sketch().of('timber')
  for (const x of BOTH) {
    for (const z of BOTH) {
      sketch.pipe(
        [
          [x * 0.24, 0.19, z * 0.24],
          [x * 0.285, 0, z * 0.285],
        ],
        [0.019, 0.012],
      )
    }
  }
  return sketch
    .of('fabric', CLOTH)
    .shape(shell)
    .cushion([0, 0.225, 0.02], [w - 2 * thick + 0.02, 0.13, d - thick - 0.05], 0.03)
    .cushion([0, top - 0.075, 0.046], [w - 2 * thick - 0.004, 0.15, d - thick - 0.02], 0.042)
}

const sofa =
  (seats: number): Draw =>
  ({ size: { w, d, h }, seat }) => {
    const top = seat ?? 0.42
    const arm = 0.15
    const wide = (w - 2 * arm) / seats
    const sketch = new Sketch().of('steel')
    for (const x of BOTH) {
      for (const z of BOTH) {
        sketch.box([x * (w / 2 - 0.12), 0.05, z * (d / 2 - 0.11)], [0.035, 0.1, 0.035])
      }
    }
    sketch
      .of('fabric', CLOTH)
      .cushion([0, 0.18, 0], [w - 0.02, 0.17, d - 0.02], 0.03)
      .cushion([0, 0.42, -d / 2 + 0.085], [w - 0.02, 0.55, 0.17], 0.06)
    for (const side of BOTH) {
      sketch.cushion([side * (w / 2 - arm / 2), 0.345, 0], [arm, 0.49, d], 0.055)
    }
    const deep = d - 0.19
    for (let i = 0; i < seats; i++) {
      const x = -w / 2 + arm + wide * (i + 0.5)
      sketch
        .cushion([x, top - 0.08, d / 2 - deep / 2 - 0.003], [wide - 0.008, 0.16, deep], 0.042)
        .shape(
          pad(wide - 0.02, h - top + 0.03, 0.19, { roundness: 0.28, firmness: 5 }),
          [x, h - (h - top) / 2 - 0.022, -d / 2 + 0.225],
          { turn: [-0.2, 0, 0] },
        )
    }
    if (seats < 3) return sketch
    // Somebody has left it against the arm.
    const loose = pad(0.42, 0.42, 0.16, { roundness: 0.2, firmness: 2.6 }).rotateX(-0.42)
    return sketch
      .of('fabric', { color: '#c2a878' })
      .shape(loose, [-w / 2 + arm + 0.2, top + 0.185, 0.02], { turn: [0, 0.95, 0] })
  }
export const sofaForTwo = sofa(2)
export const sofaForThree = sofa(3)

const ease = (t: number) => {
  const s = Math.min(1, Math.max(0, t))
  return s * s * (3 - 2 * s)
}

/** How far from an edge to cut, so that a quarter of a circle is seen as round. */
const ROUND = [0, 0.134, 0.5, 1] as const
/** From nothing, on the edge, to all of its thickness, as a quarter of a circle does. */
const roundOff = (away: number, radius: number) =>
  Math.sqrt(1 - (1 - Math.min(1, Math.max(0, away) / radius)) ** 2)

/** Walks along a path at an even pace: `at` says where it is when it has done a share of it. */
function walk(corners: readonly (readonly [x: number, z: number, radius?: number])[]) {
  // `outline` closes the path; the last side is not walked.
  const points = outline(corners, 8)
  const lengths = [0]
  for (let i = 1; i < points.length; i++) {
    const [p, q] = [points[i - 1] ?? [0, 0], points[i] ?? [0, 0]]
    lengths.push((lengths[i - 1] ?? 0) + Math.hypot(q[0] - p[0], q[1] - p[1]))
  }
  const length = lengths.at(-1) ?? 1
  const at = (share: number): Flat => {
    const wanted = share * length
    const next = Math.max(
      1,
      lengths.findIndex((done) => done >= wanted - 1e-9),
    )
    const [p, q] = [points[next - 1] ?? [0, 0], points[next] ?? [0, 0]]
    const [from, to] = [lengths[next - 1] ?? 0, lengths[next] ?? 1]
    const t = (wanted - from) / (to - from || 1)
    return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]
  }
  return { at, length }
}
