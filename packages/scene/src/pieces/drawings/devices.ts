import type { PieceSpec } from '../../catalog/index.ts'
import { board, surface } from '../bodies.ts'
import { type Draw, Sketch } from '../sketch.ts'

type Size = PieceSpec['size']

const BOTH = [-1, 1] as const
/** Something that was drawn standing up and lies against what is in front of it. */
const FACING = [Math.PI / 2, 0, 0] as const

/** A screen is a rectangle that gives light: its picture goes from corner to corner. */
function screen(width: number, height: number) {
  const [x, y] = [width / 2, height / 2]
  return surface(
    [
      [-x, -y, 0],
      [x, -y, 0],
      [x, y, 0],
      [-x, y, 0],
    ],
    [0, 1, 2, 0, 2, 3],
    [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
  )
}

/** A flat screen with a thin edge and the bulge behind it where its works are. */
function display(
  sketch: Sketch,
  [x, y, z]: [number, number, number],
  w: number,
  h: number,
  turn = 0,
) {
  const place = { turn: [0, turn, 0] as const }
  const [sin, cos] = [Math.sin(turn), Math.cos(turn)]
  const behind = (far: number) => [x - sin * far, y, z - cos * far] as const
  return sketch
    .of('dark')
    .cushion([x, y, z], [w, h, 0.02], 0.007, place)
    .of('lacquer', { color: '#565e61' })
    .cushion(behind(0.006), [w - 0.006, h - 0.006, 0.014], 0.005, place)
    .cushion(behind(0.022), [w * 0.62, h * 0.6, 0.034], 0.014, place)
    .of('metal')
    .box([x + sin * 0.0101, y - h / 2 + 0.007, z + cos * 0.0101], [w - 0.02, 0.004, 0.001], place)
    .of('screen')
    .shape(screen(w - 0.018, h - 0.026), [x + sin * 0.0106, y + 0.005, z + cos * 0.0106], place)
}

export const monitor: Draw = ({ size: { w, d, h } }) => {
  const high = 0.36
  const middle = h - high / 2
  return display(new Sketch(), [0, middle, 0.02], w, high)
    .of('metal')
    .prism(board(0.25, d - 0.02, 0.03), [0, 0.01, 0], 0.01)
    .box([0, middle / 2, -0.052], [0.06, middle, 0.014])
    .box([0, middle, -0.035], [0.09, 0.09, 0.03])
}

/** On one stand with two arms, both a little turned towards whoever looks at them. */
export const dualMonitor: Draw = ({ size: { w, d, h } }) => {
  const high = 0.34
  const middle = h - high / 2
  const turn = 0.16
  const wide = (w / 2 - 0.004) / Math.cos(turn)
  const sketch = new Sketch()
  for (const side of BOTH) {
    display(sketch, [(side * w) / 4, middle, 0.035], wide, high, -side * turn)
    sketch.of('metal').pipe(
      [
        [0, middle, -0.07],
        [side * 0.13, middle, -0.075],
        [(side * w) / 4, middle, -0.02],
      ],
      0.011,
      { bend: 0.04, sides: 6 },
    )
  }
  return sketch
    .prism(board(0.3, d - 0.01, 0.03), [0, 0.01, 0], 0.01)
    .tube([0, (middle + 0.03) / 2, -0.07], 0.018, middle + 0.03)
}

export const laptop: Draw = ({ size: { w, d, h } }) => {
  const deep = 0.225
  const hinge = d / 2 - deep
  const lean = 0.31
  const [sin, cos] = [Math.sin(lean), Math.cos(lean)]
  const tall = (h - 0.012) / cos
  /** A point of the open lid: up along it, and out of its face. */
  const lid = (up: number, out: number) =>
    [0, 0.012 + up * cos + out * sin, hinge - up * sin + out * cos] as const
  const place = { turn: [-lean, 0, 0] as const }
  const sketch = new Sketch()
    .of('metal')
    .prism(board(w, deep, 0.012), [0, 0.016, hinge + deep / 2], 0.014)
    .cushion(lid(tall / 2, 0), [w, tall, 0.007], 0.003, place)
    .of('dark')
    .box(lid(tall / 2, 0.0036), [w - 0.008, tall - 0.01, 0.001], place)
    .box([0, 0.0163, hinge + 0.068], [w - 0.04, 0.0012, 0.1])
    .of('screen')
    .shape(screen(w - 0.022, tall - 0.03), lid(tall / 2 + 0.003, 0.0046), place)
    .of('lacquer', { color: '#8d9294' })
    .box([0, 0.0163, hinge + 0.17], [0.11, 0.0008, 0.068])
  // The rows of keys, with the space bar shorter than the others.
  sketch.of('lacquer', { color: '#4a4f52' })
  for (let row = 0; row < 5; row++) {
    const z = hinge + 0.028 + row * 0.02
    const wide = row === 4 ? 0.11 : w - 0.052
    sketch.box([0, 0.0175, z], [wide, 0.0014, 0.014])
  }
  return sketch
}

export const tower: Draw = ({ size: { w, d, h } }) => {
  const sketch = new Sketch()
    .of('dark')
    .cushion([0, h / 2 + 0.006, -0.006], [w, h - 0.012, d - 0.014], 0.008)
    .of('steel')
    .box([0, h / 2 + 0.006, d / 2 - 0.011], [w - 0.024, h - 0.05, 0.02])
    .of('lacquer', { color: '#5b6366' })
  // Air comes in through the front and goes out through the top.
  for (let i = 0; i < 9; i++) {
    sketch.box([0, 0.06 + i * 0.026, d / 2 - 0.001], [w - 0.06, 0.008, 0.002])
    sketch.box([0, h + 0.0005, -0.15 + i * 0.03], [w - 0.07, 0.001, 0.01])
  }
  sketch
    .of('metal')
    .tube([w / 2 - 0.045, h - 0.055, d / 2 - 0.001], 0.012, 0.004, { turn: FACING })
    .of('light')
    .box([w / 2 - 0.045, h - 0.085, d / 2], [0.022, 0.006, 0.003])
    .of('dark')
  for (const x of BOTH) {
    for (const z of BOTH) sketch.tube([x * 0.07, 0.005, z * 0.17], 0.014, 0.01)
  }
  return sketch
}

/** A wedge with its keys, a small screen and the handset lying on the left. */
export const phone: Draw = ({ size: { w, d } }) => {
  const lean = 0.45
  const [sin, cos] = [Math.sin(lean), Math.cos(lean)]
  /** A point of the sloping face: across, up along it, and out of it. */
  const face = (x: number, up: number, out: number) =>
    [x, 0.0567 + up * sin + out * cos, -up * cos + out * sin] as const
  const place = { turn: [lean, 0, 0] as const }
  const sketch = new Sketch()
    .of('dark')
    .cushion(face(0, 0, -0.008), [w, 0.022, d / cos - 0.018], 0.007, place)
    .box([0, 0.02, -0.045], [w - 0.03, 0.04, 0.07])
    .cushion(face(-w / 2 + 0.032, 0, 0.018), [0.044, 0.018, d / cos - 0.03], 0.008, place)
  for (const end of BOTH) {
    sketch.cushion(face(-w / 2 + 0.032, end * 0.064, 0.012), [0.05, 0.028, 0.044], 0.01, place)
  }
  sketch
    .of('screen')
    .shape(screen(0.1, 0.036), face(0.036, 0.055, 0.0035), { turn: [lean - Math.PI / 2, 0, 0] })
    .of('lacquer', { color: '#c9cdcd' })
  for (let row = 0; row < 4; row++) {
    for (let column = 0; column < 3; column++) {
      sketch.box(
        face(0.008 + column * 0.026, 0.018 - row * 0.022, 0.004),
        [0.018, 0.003, 0.014],
        place,
      )
    }
  }
  sketch.of('light').box(face(w / 2 - 0.012, 0.018, 0.004), [0.006, 0.003, 0.02], place)
  // The coil of the handset, going round the back.
  const y = 0.012
  return sketch.of('dark').pipe(
    [
      [-w / 2 + 0.03, y + 0.02, d / 2 - 0.03],
      [-w / 2 + 0.012, y, d / 2 - 0.05],
      [-w / 2 + 0.012, y, -0.02],
    ],
    0.005,
    { bend: 0.02, sides: 5 },
  )
}

/** Trays below, the works in the middle, and the scanner with its lid on top. */
export const printer: Draw = ({ size: { w, d, h } }) => {
  const body = { color: '#e3e3df' }
  const front = d / 2 - 0.014
  const sketch = new Sketch()
    .of('dark')
    .box([0, 0.035, 0], [w - 0.1, 0.05, d - 0.1])
    .of('lacquer', body)
    .cushion([0, 0.335, -0.01], [w, 0.55, d - 0.03], 0.012)
    .of('steel')
    .box([0, 0.335, front - 0.002], [w - 0.03, 0.52, 0.006])
  for (const x of BOTH) {
    for (const z of BOTH) {
      sketch.of('dark').ball([x * (w / 2 - 0.09), 0.024, z * (d / 2 - 0.09)], [0.024, 0.024, 0.024])
    }
  }
  // Four trays, each with the dent to pull it from.
  for (let i = 0; i < 4; i++) {
    const y = 0.14 + i * 0.13
    sketch
      .of('lacquer', body)
      .box([0, y, front + 0.004], [w - 0.03, 0.122, 0.014])
      .of('dark')
      .box([0, y + 0.036, front + 0.0115], [0.15, 0.022, 0.002])
      .of('lacquer', { color: '#8fb0a6' })
      .box([w / 2 - 0.075, y + 0.036, front + 0.0115], [0.035, 0.018, 0.002])
  }
  // Where the copies come out: a hollow with paper in it.
  sketch
    .of('lacquer', body)
    .box([0, 0.72, -d / 2 + 0.12], [w - 0.02, 0.22, 0.2])
    .box([-w / 2 + 0.035, 0.72, 0], [0.05, 0.22, d - 0.06])
    .of('lacquer', { color: '#aeb2b1' })
    .box([0, 0.622, 0.01], [w - 0.04, 0.024, d - 0.08])
    .of('matte', { color: '#fbfaf6' })
    .box([0.02, 0.643, 0.06], [0.3, 0.018, 0.21], { turn: [0.05, 0, 0] })
    .of('lacquer', body)
    .cushion([0, 0.9, -0.015], [w, 0.14, d - 0.03], 0.012)
    .of('dark')
    .box([0, 0.975, -0.02], [w - 0.03, 0.012, d - 0.06])
    .of('lacquer', { color: '#c4c7c5' })
    .cushion([0, 1.03, -0.03], [w - 0.02, 0.1, d - 0.08], 0.02)
    .of('lacquer', body)
    .cushion([-0.05, h - 0.026, -0.06], [w - 0.2, 0.05, d - 0.2], 0.016)
    .of('dark')
    .box([-0.05, h + 0.0005, -0.06], [0.3, 0.002, 0.23])
  return sketch
    .of('dark')
    .cushion([w / 2 - 0.13, 0.985, d / 2 - 0.045], [0.22, 0.018, 0.12], 0.007, {
      turn: [0.6, 0, 0],
    })
    .of('screen')
    .shape(screen(0.19, 0.095), [w / 2 - 0.13, 0.9935, d / 2 - 0.0395], {
      turn: [0.6 - Math.PI / 2, 0, 0],
    })
    .of('light')
    .box([-w / 2 + 0.08, 0.93, front + 0.0005], [0.05, 0.006, 0.003])
}

/** Heights of what is mounted in the rack, in units of 44.5 mm, from the floor up. */
const MOUNTED = [4, 2, 2, 1, 1, 2, 4, 2, 1, 2, 2, 1, 4, 1, 2, 2, 1, 1, 2, 1, 2, 1]
const UNIT = 0.0445

/**
 * Perforated doors in front and behind, so that whichever way it is turned the camera sees what it
 * holds: machines one over the other, and their pilot lights.
 */
export const rack: Draw = ({ size: { w, d, h } }: { size: Size }) => {
  const [wall, sill, lintel] = [0.035, 0.09, h - 0.06]
  const [middle, high] = [(sill + lintel) / 2, lintel - sill]
  const sketch = new Sketch()
    .of('lacquer', { color: '#697175' })
    .box([0, sill / 2, 0], [w - 0.03, sill, d - 0.03])
    .box([0, (h + lintel) / 2, 0], [w, h - lintel, d])
  for (const side of BOTH) {
    sketch.box([side * (w - wall) * 0.5, middle, 0], [wall, high, d])
    sketch.box([0, middle, side * (d / 2 - 0.012)], [0.03, high, 0.024])
  }

  let bottom = sill + 0.01
  MOUNTED.forEach((units, i) => {
    const [tall, back] = [units * UNIT, d / 2 - 0.05]
    const y = bottom + tall / 2
    if (i % 3 === 1) sketch.of('steel')
    else sketch.of('lacquer', { color: i % 3 === 0 ? '#aab1b3' : '#7d8588' })
    sketch.box([0, y, 0], [w - 2 * wall, tall - 0.008, 2 * back])
    sketch.of('light')
    for (const side of BOTH) {
      for (let k = 0; k <= i % 3; k++) {
        sketch.box([side * (0.2 - k * 0.04), y, side * back], [0.026, 0.016, 0.006])
      }
    }
    bottom += tall
  })

  sketch.of('steel')
  for (const z of [-0.24, 0.04]) sketch.tube([0, h + 0.002, z], 0.11, 0.004)
  sketch.box([0, h + 0.002, 0.34], [w - 0.2, 0.004, 0.08])
  for (const side of BOTH) sketch.box([side * (w / 2), middle, 0], [0.003, 0.01, d - 0.06])

  sketch.of('perforated')
  for (const side of BOTH) {
    sketch.box([0, middle, side * (d / 2 - 0.004)], [w - 2 * wall, high, 0.004])
  }
  return sketch
}

export const accessPoint: Draw = ({ size: { w, d, h } }) =>
  new Sketch()
    .of('lacquer', { color: '#f0f0ec' })
    .lathe(
      [
        [0, 0],
        [w / 2 - 0.022, 0],
        [w / 2 - 0.004, 0.012],
        [w / 2, 0.022],
        [w / 2 - 0.006, 0.034],
        [w / 2 - 0.03, d - 0.004],
        [0, d],
      ],
      [0, h / 2, -d / 2],
      { turn: FACING },
    )
    .of('light')
    .lathe(
      [
        [0.026, d - 0.002],
        [0.033, d - 0.002],
        [0.033, d + 0.001],
        [0.026, d + 0.001],
      ],
      [0, h / 2, -d / 2],
      { turn: FACING },
    )

/** Held away from the wall by its bracket: from the side, the gap is seen. */
export const wallScreen: Draw = ({ size: { w, d, h } }) =>
  new Sketch()
    .of('steel')
    .box([0, h / 2, -d / 2 + 0.012], [w * 0.42, h * 0.44, 0.024])
    .of('dark')
    .cushion([0, h / 2, 0.006], [w * 0.86, h * 0.8, 0.044], 0.012)
    .cushion([0, h / 2, d / 2 - 0.013], [w, h, 0.022], 0.008)
    .of('metal')
    .box([0, 0.008, d / 2 - 0.0015], [w - 0.02, 0.005, 0.002])
    .of('screen')
    .shape(screen(w - 0.024, h - 0.034), [0, h / 2 + 0.004, d / 2 - 0.0012])
