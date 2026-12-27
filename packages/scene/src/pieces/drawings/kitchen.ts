import { board, disc } from '../bodies.ts'
import { type Draw, Sketch } from '../sketch.ts'
import { backing, front } from './storage.ts'

const BOTH = [-1, 1] as const
const FACING = [Math.PI / 2, 0, 0] as const
const WHITE = { color: '#f4f2ee' }

/**
 * Four units under one top, with a sink cut into it and a hob let into it. Both in the middle: the two
 * ends are left free, which is where plans put the coffee machine and the plant.
 */
export const kitchenCounter: Draw = ({ size }) => {
  const { w, d, h } = size
  const [base, thick, groove] = [0.09, 0.036, 0.028]
  const under = h - thick
  const doors = { ...size, d: d - 0.03 }
  const face = doors.d / 2
  const sketch = new Sketch()
    .of('dark')
    .box([0, base / 2, -0.03], [w - 0.02, base, d - 0.1])
    .box(
      ...backing([0, (base + under - groove) / 2], [w - 0.03, under - groove - base - 0.004], face),
    )
    .box([0, under - groove / 2 - 0.002, face - 0.03], [w - 0.03, groove, 0.02])
    .of('lacquer', { color: '#e4e2dc', tint: true })
  const sink = { x: 0.29, z: 0, w: 0.46, d: 0.38, deep: 0.17 }
  const [left, right] = [sink.x - sink.w / 2, sink.x + sink.w / 2]
  const [back, near] = [sink.z - sink.d / 2, sink.z + sink.d / 2]
  const floor = h - sink.deep
  // The body is open under the sink: with a lid, that is what would be seen through it.
  const behind = -d / 2 + 0.008
  const inside = face - 0.026 - behind
  for (const [x0, x1, top, deep] of [
    [-w / 2, left, under, inside],
    [right, w / 2, under, inside],
    [left, right, floor - 0.006, inside],
    [left, right, under, 0.02],
  ] as const) {
    sketch.box([(x0 + x1) / 2, (base + top) / 2, behind + deep / 2], [x1 - x0, top - base, deep])
  }
  const units = 4
  const wide = w / units
  const tall = under - groove - base
  for (let i = 0; i < units; i++) {
    const x = -w / 2 + i * wide
    if (i !== 1) {
      front(sketch, doors, { handle: 0 }, [x, base, wide, tall])
      continue
    }
    // One of the units is of drawers.
    let y = base
    for (const share of [0.42, 0.34, 0.24]) {
      front(sketch, doors, { handle: 0 }, [x, y, wide, tall * share])
      y += tall * share
    }
  }

  const slab = (x0: number, x1: number, z0: number, z1: number) =>
    sketch.box([(x0 + x1) / 2, h - thick / 2, (z0 + z1) / 2], [x1 - x0, thick, z1 - z0])
  sketch.of('stone')
  slab(-w / 2, left, -d / 2, d / 2)
  slab(right, w / 2, -d / 2, d / 2)
  slab(left, right, -d / 2, back)
  slab(left, right, near, d / 2)
  sketch.of('metal').box([sink.x, floor, sink.z], [sink.w, 0.006, sink.d])
  for (const side of BOTH) {
    sketch
      .box(
        [sink.x + (side * sink.w) / 2, h - sink.deep / 2 - 0.001, sink.z],
        [0.012, sink.deep, sink.d + 0.004],
      )
      .box(
        [sink.x, h - sink.deep / 2 - 0.001, sink.z + (side * sink.d) / 2],
        [sink.w + 0.004, sink.deep, 0.012],
      )
      .box([sink.x + (side * sink.w) / 2, h + 0.0015, sink.z], [0.024, 0.003, sink.d + 0.024])
      .box([sink.x, h + 0.0015, sink.z + (side * sink.d) / 2], [sink.w, 0.003, 0.024])
  }
  sketch.of('dark').prism(disc(0.028, 18), [sink.x, floor + 0.005, sink.z - 0.06], 0.004)

  const hob = { x: -0.28, w: 0.5, d: 0.46 }
  sketch.prism(board(hob.w, hob.d, 0.014), [hob.x, h + 0.004, 0], 0.005)
  sketch.of('lacquer', { color: '#7d8587' })
  for (const [x, z, radius] of [
    [-0.12, -0.1, 0.075],
    [0.12, -0.1, 0.09],
    [-0.12, 0.1, 0.09],
    [0.12, 0.1, 0.075],
  ] as const) {
    sketch.lathe(
      [
        [radius - 0.004, 0],
        [radius, 0],
        [radius, 0.0012],
        [radius - 0.004, 0.0012],
      ],
      [hob.x + x, h + 0.004, z],
    )
  }
  return sketch
}

/** For espresso: its group, a cup under it and the others warming on top. */
export const coffeeMachine: Draw = ({ size: { w, d, h } }) => {
  const roof = h - 0.07
  const cup = (sketch: Sketch, x: number, y: number, z: number, isUpsideDown = false) => {
    const [foot, lip] = isUpsideDown ? [0.033, 0.021] : [0.021, 0.033]
    return sketch.of('lacquer', WHITE).lathe(
      [
        [0, 0],
        [foot, 0],
        [lip, 0.046],
        ...(isUpsideDown
          ? []
          : ([
              [lip - 0.004, 0.046],
              [foot - 0.003, 0.008],
            ] as const)),
        [0, isUpsideDown ? 0.046 : 0.008],
      ],
      [x, y, z],
      { sides: 14 },
    )
  }
  const sketch = new Sketch()
    .of('metal')
    .cushion([0, 0.05, 0], [w, 0.075, d - 0.01], 0.012)
    .cushion([0, roof - 0.055, -0.01], [w, 0.11, d - 0.03], 0.014)
    .of('dark')
    .box([0, 0.21, -0.098], [w - 0.012, 0.26, d - 0.214])
    .box([0, 0.0885, 0.1], [w - 0.05, 0.003, 0.18])
    .of('steel')
  for (let i = 0; i < 9; i++) {
    sketch.box([0, 0.091, 0.022 + i * 0.019], [w - 0.06, 0.004, 0.008])
  }
  for (const x of BOTH) {
    for (const z of BOTH) {
      sketch.of('dark').tube([x * (w / 2 - 0.04), 0.007, z * (d / 2 - 0.05)], 0.016, 0.014)
    }
  }
  sketch
    .of('metal')
    .tube([-0.05, roof - 0.13, 0.1], 0.036, 0.045)
    .of('steel')
    .tube([-0.05, roof - 0.163, 0.1], 0.038, 0.026)
    .of('dark')
    .pipe(
      [
        [-0.05, roof - 0.163, 0.13],
        [-0.05, roof - 0.178, d / 2 - 0.004],
      ],
      [0.011, 0.014],
    )
    .of('metal')
    .pipe(
      [
        [0.12, roof - 0.1, 0.12],
        [0.13, roof - 0.13, 0.15],
        [0.135, 0.13, 0.155],
      ],
      0.006,
      { bend: 0.02, sides: 6 },
    )
    .tube([0.085, roof - 0.055, d / 2 - 0.022], 0.022, 0.012, { turn: FACING })
    .of('light')
    .box([-0.1, roof - 0.055, d / 2 - 0.024], [0.03, 0.01, 0.004])
  cup(sketch, -0.05, 0.093, 0.1)
  // A rail round the top, so that the cups that warm there do not fall.
  const [x, z] = [w / 2 - 0.016, d / 2 - 0.035]
  sketch.of('metal').pipe(
    [
      [-x, roof + 0.03, -z],
      [x, roof + 0.03, -z],
      [x, roof + 0.03, z],
      [-x, roof + 0.03, z],
    ],
    0.004,
    { bend: 0.03, isClosed: true, sides: 5 },
  )
  for (let i = 0; i < 6; i++) {
    cup(sketch, -0.095 + (i % 3) * 0.085, roof, -0.11 + Math.floor(i / 3) * 0.085, true)
  }
  return cup(sketch, -0.01, roof + 0.024, -0.07, true)
}

/** Two doors, the small one below, and what somebody has stuck on the big one. */
export const fridge: Draw = ({ size: { w, d, h } }) => {
  const [base, split, handle, door] = [0.05, 0.66, 0.034, 0.05]
  const face = d / 2 - handle
  const sketch = new Sketch()
    .of('dark')
    .box([0, base / 2, -0.02], [w - 0.04, base, d - 0.12])
    .box([0, (base + h) / 2, face - door - 0.003], [w - 0.03, h - base - 0.02, 0.014])
    // The rubber between both doors.
    .box([0, split, face - door / 2 - 0.0015], [w - 0.02, 0.01, door - 0.003])
    .of('lacquer', { color: '#c9cccb' })
    .box(
      [0, (base + h) / 2, (face - door - d / 2) / 2 - 0.004],
      [w, h - base, face - door + d / 2 - 0.008],
    )
    .of('metal')
  for (const [low, high] of [
    [base + 0.004, split - 0.005],
    [split + 0.005, h],
  ] as const) {
    sketch.prism(board(w, door, 0.011), [0, high, face - door / 2], high - low)
  }
  sketch.of('steel')
  for (const [low, high] of [
    [split - 0.32, split - 0.06],
    [split + 0.06, split + 0.58],
  ] as const) {
    sketch.pipe(
      [
        [-w / 2 + 0.06, low, face - 0.004],
        [-w / 2 + 0.06, low, d / 2 - 0.009],
        [-w / 2 + 0.06, high, d / 2 - 0.009],
        [-w / 2 + 0.06, high, face - 0.004],
      ],
      0.009,
      { bend: 0.014, sides: 6 },
    )
  }
  for (const [x, y, wide, high, color, turn] of [
    [0.1, 1.42, 0.13, 0.17, '#f3efe4', 0.05],
    [0.12, 1.2, 0.075, 0.075, '#e6cf7e', -0.09],
    [0.02, 1.25, 0.075, 0.075, '#a9cbbd', 0.07],
  ] as const) {
    sketch
      .of('matte', { color })
      .box([x, y, face + 0.0015], [wide, high, 0.002], { turn: [0, 0, turn] })
      .of('dark')
      .tube([x, y + high / 2 - 0.014, face + 0.004], 0.008, 0.005, { turn: FACING })
  }
  return sketch
}

/** The bottle upside down, and two taps: one for cold water and one for hot. */
export const waterCooler: Draw = ({ size: { w, d, h } }) => {
  const top = 0.74
  const sketch = new Sketch()
    .of('lacquer', { color: '#e8e8e4' })
    .cushion([0, 0.235, 0], [w - 0.016, 0.47, d - 0.014], 0.022)
    .cushion([0, top - 0.045, 0], [w - 0.016, 0.09, d - 0.014], 0.022)
    .box([0, 0.56, -0.07], [w - 0.03, 0.24, d - 0.16])
    .of('dark')
    .box([0, 0.56, 0.0535], [w - 0.06, 0.21, 0.006])
    .box([0, 0.473, 0.11], [w - 0.07, 0.006, 0.09])
    .lathe([
      [0.058, top - 0.002],
      [0.068, top + 0.012],
      [0.045, top + 0.012],
    ])
  for (const [x, color] of [
    [-0.05, '#6d9dbb'],
    [0.05, '#d3d6d4'],
  ] as const) {
    sketch
      .of('lacquer', { color })
      .cushion([x, 0.61, 0.08], [0.03, 0.034, 0.05], 0.008)
      .tube([x, 0.585, 0.093], 0.008, 0.02)
  }
  sketch.of('steel')
  for (let i = 0; i < 5; i++) sketch.box([0, 0.478, 0.078 + i * 0.016], [w - 0.09, 0.003, 0.006])
  return sketch.of('water').lathe([
    [0.034, top],
    [0.034, top + 0.03],
    [0.12, top + 0.085],
    [0.132, top + 0.11],
    [0.132, top + 0.17],
    [0.126, top + 0.18],
    [0.132, top + 0.19],
    [0.132, h - 0.035],
    [0.118, h - 0.008],
    [0.09, h],
    [0, h],
  ])
}
