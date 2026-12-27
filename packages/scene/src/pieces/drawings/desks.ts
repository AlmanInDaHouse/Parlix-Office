import type { PieceSpec } from '../../catalog/index.ts'
import { Boxes } from '../../geometry/boxes.ts'
import { board, disc, outline } from '../bodies.ts'
import { type Draw, Sketch } from '../sketch.ts'

type Size = PieceSpec['size']

const TOP = 0.026
const LEG = { wide: 0.03, deep: 0.055 }
const WHITE = '#e4e2dc'

/**
 * The steel under a table: portals across it, and the beam that joins them, with the tray for the
 * cables. Whoever sits at it looks towards +z, so the beam is on that side, out of the way of knees.
 */
function frame(sketch: Sketch, { w, d, h }: Size, portals = 2) {
  const under = h - TOP
  const [first, reach] = [w / 2 - 0.06, d / 2 - 0.05 - LEG.deep / 2]
  sketch.of('steel')
  for (let i = 0; i < portals; i++) {
    const x = -first + (2 * first * i) / (portals - 1)
    for (const end of [-1, 1]) {
      sketch.box([x, under / 2, end * reach], [LEG.wide, under, LEG.deep])
    }
    sketch.box([x, under - 0.015, 0], [LEG.wide, 0.03, 2 * reach])
  }
  return sketch.box([0, under - 0.02, d * 0.14], [2 * first, 0.04, 0.03])
}

/** Where the cables of a desk go down: a cap on the top and a tray under it. */
const cables = (sketch: Sketch, { h }: Size, [x, z]: [number, number], tray: number) =>
  sketch
    .of('dark')
    .prism(disc(0.032, 20), [x, h + 0.002, z], 0.003)
    .box([x > 0 ? x - tray / 2 : x + tray / 2, h - TOP - 0.075, z - 0.03], [tray, 0.05, 0.11])

export const straightDesk: Draw = ({ size }) => {
  const { w, d, h } = size
  const sketch = frame(new Sketch(), size)
  return cables(sketch, size, [w / 2 - 0.16, d / 2 - 0.08], w * 0.6)
    .of('oak', { tint: true })
    .prism(board(w, d, 0.014), [0, h, 0], TOP)
}

/** The return is on the left hand of whoever sits at it, in the corner that is left free. */
export const cornerDesk: Draw = ({ size: { w, d, h } }) => {
  const [x, z] = [w / 2, d / 2]
  const sketch = new Sketch().of('steel')
  const under = h - TOP
  for (const [across, along] of [
    [-1, 1],
    [1, 1],
    [1, -1],
    [-1, 0.13],
    [0.13, -1],
  ] as const) {
    sketch.box([across * (x - 0.06), under / 2, along * (z - 0.07)], [0.04, under, 0.04])
  }
  return sketch
    .box([0, under - 0.02, z - 0.07], [w - 0.12, 0.04, 0.03])
    .box([x - 0.06, under - 0.02, 0], [0.03, 0.04, d - 0.14])
    .of('dark')
    .prism(disc(0.032, 20), [x - 0.12, h + 0.002, z - 0.12], 0.003)
    .box([-0.1, under - 0.075, z - 0.12], [w * 0.5, 0.05, 0.11])
    .of('oak', { tint: true })
    .prism(
      outline([
        [x, -z, 0.014],
        [x, z, 0.014],
        [-x, z, 0.014],
        [-x, 0, 0.014],
        [0, 0, 0.22],
        [0, -z, 0.014],
      ]),
      [0, h, 0],
      TOP,
    )
}

/** Four places, two and two face to face, with a channel for the cables between them. */
export const benchDesk: Draw = ({ size }) => {
  const { w, d, h } = size
  const [wide, deep] = [w / 2, d / 2 - 0.03]
  const sketch = frame(new Sketch(), size, 3)
    .of('dark')
    .box([0, h - 0.075, 0], [w * 0.86, 0.09, 0.14])
    .of('steel')
    .box([0, h - 0.008, 0], [w - 0.02, 0.01, 0.05])
  sketch.of('oak', { tint: true })
  for (const x of [-wide / 2, wide / 2]) {
    for (const side of [-1, 1]) {
      const z = side * (d / 2 - deep / 2)
      sketch.prism(board(wide - 0.006, deep, 0.012), [x, h, z], TOP)
    }
  }
  return sketch
}

/** Walnut, with a chest of drawers on the side of the left hand and a leather pad to write on. */
export const bossDesk: Draw = ({ size: { w, d, h } }) => {
  const thick = 0.042
  const under = h - thick
  const chest = { x: w / 2 - 0.34, w: 0.46, d: d - 0.16 }
  const sketch = new Sketch()
    .of('walnut', { tint: true })
    .prism(board(w, d, 0.02), [0, h, 0], thick)
    .box([-w / 2 + 0.1, under / 2, 0], [0.045, under, d - 0.14])
    .box([-0.12, under - 0.24, d / 2 - 0.2], [w - 0.62, 0.48, 0.022])
    .box([chest.x, under / 2 + 0.03, 0.005], [chest.w, under - 0.06, chest.d - 0.01])
    .of('dark')
    .box([chest.x, 0.03, 0], [chest.w - 0.06, 0.06, chest.d - 0.06])
    .box([chest.x, under / 2 + 0.03, -chest.d / 2 + 0.001], [chest.w - 0.02, under - 0.08, 0.022])
  // Each front a finger away from the next: those dark lines are what tells how big it is.
  const fronts = [0.15, 0.2, 0.26]
  let top = under - 0.012
  for (const tall of fronts) {
    sketch
      .of('walnut', { tint: true })
      .box([chest.x, top - tall / 2, -chest.d / 2 - 0.006], [chest.w - 0.012, tall - 0.01, 0.018])
      .of('brass')
      .box([chest.x, top - 0.045, -chest.d / 2 - 0.022], [0.14, 0.012, 0.014])
    top -= tall
  }
  return sketch
    .of('leather', { color: '#38413d' })
    .prism(board(0.72, 0.44, 0.03), [-0.12, h + 0.004, -d / 2 + 0.29], 0.004)
}

/** A counter to stand at: slats of oak in front and on the sides, shelves for whoever is behind. */
export const receptionDesk: Draw = ({ size: { w, d, h } }) => {
  const [low, high] = [0.08, h - 0.035]
  const middle = (low + high) / 2
  const tall = high - low
  const slats = new Boxes()
  const step = 0.05
  const row = (long: number, place: (offset: number) => [number, number, 'x' | 'z']) => {
    const count = Math.floor((long - 0.034) / step) + 1
    for (let i = 0; i < count; i++) {
      const [x, z, side] = place((i - (count - 1) / 2) * step)
      const size = side === 'z' ? ([0.034, tall, 0.024] as const) : ([0.024, tall, 0.034] as const)
      slats.add([x, middle, z], size, { skip: ['bottom', 'top'] })
    }
  }
  row(w, (offset) => [offset, d / 2 - 0.012, 'z'])
  for (const side of [-1, 1]) row(d - 0.06, (offset) => [side * (w / 2 - 0.012), offset, 'x'])
  const sketch = new Sketch()
    .of('oak', { tint: true })
    .shape(slats.build())
    .of('dark')
    .box([0, low / 2, 0.02], [w - 0.1, low, d - 0.12])
    .box([0, middle, d / 2 - 0.034], [w - 0.05, tall, 0.02])
    .of('lacquer', { color: WHITE })
    .box([0, middle, d / 2 - 0.05], [w - 0.06, tall, 0.012])
  for (const side of [-1, 0, 1]) {
    const x = side * (w / 2 - 0.035)
    sketch.box([x, middle, -0.02], [0.022, tall, d - 0.06])
  }
  for (const y of [low + 0.012, 0.42, 0.74]) {
    sketch.box([0, y, -0.03], [w - 0.08, 0.022, d - 0.14])
  }
  return sketch.of('stone', { color: '#f1efe9' }).prism(board(w, d, 0.02), [0, h, 0], h - high)
}
