import { board, disc, type Flat, outline } from '../bodies.ts'
import { type Draw, Sketch } from '../sketch.ts'

const BOTH = [-1, 1] as const
/** Something that was drawn lying down and looks to the front: what was behind goes up. */
const FACING = [Math.PI / 2, 0, 0] as const
const PAPER = '#f4f1ea'

/** A plain field inside a border of the same wool, a little darker. */
export const rug: Draw = ({ size: { w, d, h } }) => {
  const color = '#a9a294'
  return new Sketch()
    .of('fabric', { color: '#7f796d', tint: 0.74 })
    .prism(board(w, d, 0.02), [0, h - 0.001, 0], h - 0.001)
    .of('fabric', { color, tint: true })
    .prism(board(w - 0.16, d - 0.16, 0.01), [0, h, 0], 0.002)
    .of('fabric', { color: '#d9d4c8', tint: 1 })
    .prism(board(w - 0.3, d - 0.3, 0.004), [0, h + 0.0006, 0], 0.001)
    .of('fabric', { color, tint: true })
    .prism(board(w - 0.33, d - 0.33, 0.003), [0, h + 0.0012, 0], 0.001)
}

/** Felt over a frame, with its seams, on two feet as deep as itself. */
export const acousticScreen: Draw = ({ size: { w, d, h } }) => {
  const parts = 4
  const [low, wide] = [0.07, w / parts]
  const sketch = new Sketch().of('fabric', { color: '#5b655f', tint: 0.62 })
  sketch.box([0, (low + h) / 2 - 0.01, 0], [w - 0.03, h - low - 0.04, d - 0.03])
  sketch.of('fabric', { color: '#8d9a94', tint: true })
  for (let i = 0; i < parts; i++) {
    const x = -w / 2 + wide * (i + 0.5)
    sketch.cushion([x, (low + h) / 2, 0], [wide - 0.005, h - low, d], 0.013)
  }
  for (const side of BOTH) {
    sketch
      .of('steel')
      .box([side * (w / 2 - 0.2), low / 2 + 0.006, 0], [0.03, low, 0.02])
      .box([side * (w / 2 - 0.2), 0.005, 0], [0.2, 0.01, d])
  }
  return sketch
}

/** Lined with felt, with a shelf for the laptop, a stool and its own lamp. The door is in front. */
export const booth: Draw = ({ size: { w, d, h } }) => {
  const [wall, base, roof] = [0.07, 0.07, 0.11]
  const [inside, front] = [w - 2 * wall, d / 2 - 0.03]
  const middle = (base + h - roof) / 2
  const tall = h - roof - base
  const sketch = new Sketch().of('fabric', { color: '#76857f', tint: true })
  for (const side of BOTH) {
    sketch.cushion([side * (w / 2 - wall / 2), h / 2, 0], [wall, h - 0.02, d - 0.02], 0.016)
  }
  sketch
    .box([0, h / 2, -d / 2 + wall / 2], [inside, h - 0.03, wall])
    .cushion([0, h - roof / 2, 0], [w, roof, d], 0.018)
    .of('fabric', { color: '#c9c6bb' })
    .box([0, middle, -d / 2 + wall + 0.006], [inside, tall, 0.012])
  for (const side of BOTH) {
    sketch.box([side * (inside / 2 - 0.004), middle, -0.01], [0.012, tall, d - wall - 0.06])
  }
  sketch
    .of('dark')
    .box([0, base / 2, 0], [w - 0.04, base, d - 0.04])
    .of('fabric', { color: '#7b7a72' })
    .box([0, base + 0.004, 0], [inside - 0.002, 0.01, d - 0.142])
    .of('oak')
    .prism(board(inside - 0.02, 0.3, 0.012), [0, 1.06, -d / 2 + wall + 0.155], 0.024)
    .of('steel')
    .prism(disc(0.15, 24), [0, base + 0.02, 0.05], 0.012)
    .tube([0, base + 0.3, 0.05], 0.018, 0.56)
    .of('leather', { color: '#4d5753' })
    .lathe(
      [
        [0, 0],
        [0.155, 0],
        [0.168, 0.02],
        [0.155, 0.05],
        [0, 0.056],
      ],
      [0, base + 0.57, 0.05],
    )
    .of('lampshade')
    .box([0, h - roof - 0.008, 0.02], [inside - 0.2, 0.018, 0.4])

  // The frame of the door, with its hinges on the left of whoever comes in.
  sketch.of('steel')
  for (const side of BOTH) {
    sketch.box([side * (inside / 2 - 0.016), middle, front], [0.034, tall, 0.036])
  }
  return sketch
    .box([0, base + 0.02, front], [inside, 0.04, 0.036])
    .box([0, h - roof - 0.018, front], [inside, 0.036, 0.036])
    .of('metal')
    .pipe(
      [
        [inside / 2 - 0.06, 0.92, front + 0.004],
        [inside / 2 - 0.06, 0.92, d / 2 - 0.004],
        [inside / 2 - 0.06, 1.26, d / 2 - 0.004],
        [inside / 2 - 0.06, 1.26, front + 0.004],
      ],
      0.007,
      { bend: 0.012, sides: 6 },
    )
    .of('glass')
    .box([0, middle, front], [inside - 0.066, tall - 0.076, 0.01])
}

/** With what was left on it after the last meeting: a plan, its measures and a list. */
export const whiteboard: Draw = ({ size: { w, d, h } }) => {
  const face = d / 2 - 0.018
  const sketch = new Sketch()
    .of('metal')
    .box([0, h / 2, (face - 0.006 - d / 2) / 2], [w, h, face - 0.006 + d / 2])
    .of('lacquer', { color: '#fbfbf8' })
    .box([0, h / 2, face - 0.006], [w - 0.028, h - 0.028, 0.008])
  // Each marker writes over the one before.
  let layer = 0
  const line = (x0: number, y0: number, x1: number, y1: number, thick = 0.011) =>
    sketch.box(
      [(x0 + x1) / 2, (y0 + y1) / 2, face - 0.0015 + layer * 0.0003],
      [Math.hypot(x1 - x0, y1 - y0) + thick * 0.6, thick, 0.001],
      { turn: [0, 0, Math.atan2(y1 - y0, x1 - x0)] },
    )
  sketch.of('matte', { color: '#2f3b39' })
  for (const [x0, y0, x1, y1] of [
    [-0.72, 0.4, -0.72, 0.94],
    [-0.72, 0.94, -0.02, 0.94],
    [-0.02, 0.94, -0.02, 0.62],
    [-0.02, 0.62, -0.26, 0.62],
    [-0.26, 0.62, -0.26, 0.4],
    [-0.26, 0.4, -0.72, 0.4],
    [-0.44, 0.94, -0.44, 0.7],
  ] as const) {
    line(x0, y0, x1, y1)
  }
  sketch.of('matte', { color: '#2b7a66' })
  layer++
  line(-0.72, 0.3, -0.26, 0.3, 0.007)
  line(-0.72, 0.27, -0.72, 0.33, 0.007)
  line(-0.26, 0.27, -0.26, 0.33, 0.007)
  line(-0.64, 0.56, -0.34, 0.76, 0.009)
  line(-0.34, 0.76, -0.42, 0.75, 0.009)
  line(-0.34, 0.76, -0.38, 0.69, 0.009)
  sketch.of('matte', { color: '#4a5a75' })
  ;[0.5, 0.42, 0.56, 0.36, 0.47].forEach((long, i) => {
    const y = 0.92 - i * 0.105
    line(0.16, y, 0.19, y, 0.014)
    line(0.24, y, 0.24 + long, y, 0.009)
  })
  for (const [x, y, color, turn] of [
    [0.3, 0.3, '#e6cf7e', 0.06],
    [0.42, 0.29, '#a9cbbd', -0.05],
    [0.54, 0.305, '#e6cf7e', 0.03],
  ] as const) {
    sketch.of('matte', { color }).box([x, y, face - 0.001], [0.076, 0.076, 0.002], {
      turn: [0, 0, turn],
    })
  }
  sketch.of('metal').box([0, 0.024, d / 2 - 0.016], [w * 0.46, 0.008, 0.032])
  sketch.of('metal').box([0, 0.032, d / 2 - 0.002], [w * 0.46, 0.012, 0.004])
  for (const [x, color] of [
    [-0.22, '#2f3b39'],
    [-0.05, '#2b7a66'],
    [0.1, '#4a5a75'],
  ] as const) {
    sketch
      .of('lacquer', { color })
      .tube([x, 0.036, d / 2 - 0.018], 0.0085, 0.13, { turn: [0, 0, Math.PI / 2] })
  }
  return sketch
    .of('fabric', { color: '#59635f' })
    .box([0.28, 0.042, d / 2 - 0.018], [0.13, 0.03, 0.03])
}

/** A print in flat inks behind its mount: some hills and a low sun. The ink is what changes. */
export const picture: Draw = ({ size: { w, d, h } }) => {
  const rim = 0.018
  const [wide, high] = [w - 0.24, h - 0.2]
  const paper = d / 2 - 0.012
  const middle = h / 2 + 0.008
  const sketch = new Sketch().of('oak')
  for (const side of BOTH) {
    sketch
      .box([side * (w / 2 - rim / 2), h / 2, 0], [rim, h, d])
      .box([0, h / 2 + side * (h / 2 - rim / 2), 0], [w - 2 * rim, rim, d])
  }
  sketch
    .of('matte', { color: PAPER })
    .box([0, h / 2, (paper - d / 2) / 2], [w - 2 * rim, h - 2 * rim, paper + d / 2])
    .of('matte', { color: '#b9c6bf', tint: true })
    .box([0, middle, paper + 0.0005], [wide, high, 0.001])
    .of('matte', { color: '#f2dfb4' })
    .prism(disc(0.062, 30), [wide * 0.2, middle + high * 0.17, paper + 0.0016], 0.001, {
      turn: FACING,
    })
  /** A ridge from side to side, given by its heights over the bottom edge of the print. */
  const ridge = (heights: readonly number[], layer: number): Flat[] => {
    const step = wide / (heights.length - 1)
    const top = heights.map((y, i): [number, number, number] => [
      -wide / 2 + i * step,
      high / 2 - y * high,
      i === 0 || i === heights.length - 1 ? 0 : step * 0.5,
    ])
    return outline([[-wide / 2, high / 2, 0], ...top, [wide / 2, high / 2, 0]], 5 - layer)
  }
  sketch
    .of('matte', { color: '#83998f', tint: 0.66 })
    .prism(ridge([0.42, 0.62, 0.4, 0.52, 0.36], 0), [0, middle, paper + 0.0024], 0.0007, {
      turn: FACING,
    })
    .of('matte', { color: '#55706a', tint: 0.4 })
    .prism(ridge([0.18, 0.24, 0.42, 0.2, 0.3], 1), [0, middle, paper + 0.0032], 0.0007, {
      turn: FACING,
    })
    .of('matte', { color: '#33474a', tint: 0.2 })
    .prism(ridge([0.24, 0.1, 0.14, 0.08, 0.16], 1), [0, middle, paper + 0.004], 0.0007, {
      turn: FACING,
    })
  return sketch
}

/** A turned post with four branches at two heights. */
export const coatStand: Draw = ({ size: { w, h } }) => {
  const reach = w / 2 - 0.014
  const sketch = new Sketch()
    .of('steel')
    .lathe([
      [0, 0],
      [0.185, 0],
      [0.185, 0.008],
      [0.17, 0.016],
      [0.03, 0.024],
      [0.02, 0.04],
      [0, 0.04],
    ])
    .of('timber')
    .lathe(
      [
        [0.017, 0.03],
        [0.02, 0.5],
        [0.02, h - 0.3],
        [0.017, h - 0.03],
        [0.021, h - 0.018],
        [0.014, h],
        [0, h],
      ],
      [0, 0, 0],
      { sides: 12 },
    )
  for (let i = 0; i < 8; i++) {
    const isLow = i % 2 === 1
    const turn = (i / 8) * 2 * Math.PI
    const [sin, cos] = [Math.sin(turn), Math.cos(turn)]
    const out = isLow ? reach * 0.62 : reach
    const from = isLow ? h - 0.5 : h - 0.24
    const up = isLow ? 0.09 : 0.15
    const point = (away: number, y: number) => [sin * away, y, cos * away] as const
    sketch
      .of('timber')
      .pipe(
        [point(0.012, from), point(out * 0.72, from + up * 0.25), point(out, from + up)],
        [0.011, 0.008],
        { bend: 0.07, sides: 6 },
      )
      .ball(point(out, from + up), [0.014, 0.014, 0.014])
  }
  return sketch
}

/** Its sheet is folded over at the rim, and somebody has thrown a couple of drafts into it. */
export const bin: Draw = ({ size: { w, h } }) => {
  const rim = w / 2
  const sketch = new Sketch()
    .of('steel')
    .lathe(
      [
        [0, 0],
        [rim * 0.76, 0],
        [rim * 0.79, 0.008],
        [rim - 0.006, h - 0.02],
        [rim, h - 0.016],
        [rim, h],
        [rim - 0.012, h],
      ],
      [0, 0, 0],
      { sides: 32 },
    )
    .of('dark')
    .lathe(
      [
        [rim - 0.012, h],
        [rim * 0.8, 0.03],
        [0, 0.03],
      ],
      [0, 0, 0],
      { sides: 32 },
    )
    .of('matte', { color: PAPER })
  for (const [x, y, z, radius, turn] of [
    [-0.02, 0.29, -0.05, 0.05, 0.4],
    [-0.055, 0.275, 0.035, 0.044, 1.3],
    [0.05, 0.28, 0.005, 0.047, 2.2],
  ] as const) {
    // Few faces and no round edges: it is crumpled paper.
    sketch.crumple([x, y, z], radius, turn)
  }
  return sketch.of('matte', { color: '#d8d2c4' }).prism(disc(rim * 0.86, 20), [0, 0.25, 0], 0.01)
}
