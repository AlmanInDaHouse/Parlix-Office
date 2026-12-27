import type { PieceSpec } from '../../catalog/index.ts'
import { seeded } from '../../random.ts'
import type { Triple } from '../bodies.ts'
import { type Draw, Sketch } from '../sketch.ts'

type Size = PieceSpec['size']

const BOTH = [-1, 1] as const
const PAINTED = { color: '#e4e2dc', tint: true }
/** Between two doors. It is what tells how big a cabinet is, so it is a bit wider than a real one. */
const GAP = 0.012
const DOOR = 0.018
/**
 * What is seen between two doors is this far behind their faces. Any deeper, whoever looks from above
 * would see the edge of the one below instead, in full light: a white line where there is a gap.
 */
const SHADE = 0.005

interface Body {
  /** From the floor to the bottom of the doors. */
  base: number
  /** What is on top of the doors: a lid, or nothing if the doors go up to the end. */
  lid: number
  /** How much the handles stand out: the doors stay that far behind. */
  handle: number
}

/** The box of a cabinet, a little behind its doors, over a plinth that is in the shade. */
export function carcass(sketch: Sketch, { w, d, h }: Size, { base, lid, handle }: Body): Sketch {
  const front = d / 2 - handle - DOOR
  const deep = front + d / 2
  const [middle, tall] = [(base + h - lid) / 2, h - lid - base]
  return sketch
    .of('dark')
    .box([0, base / 2, -handle / 2], [w - 0.05, base, d - handle - 0.05])
    .box(...backing([0, middle], [w - 0.03, tall - 0.02], front + DOOR))
    .of('lacquer', PAINTED)
    .box([0, middle, front - deep / 2 - 0.004], [w, tall, deep - 0.008])
}

/** The dark board behind some doors, whose faces are at `face`. */
export const backing = (
  [x, y]: readonly [number, number],
  [w, h]: readonly [number, number],
  face: number,
): [center: Triple, size: Triple] => {
  const thick = DOOR + 0.01 - SHADE
  return [
    [x, y, face - SHADE - thick / 2],
    [w, h, thick],
  ]
}

/**
 * One front: a door or a drawer, given by its left, its bottom, its width and its height. The first and
 * the last end where the sides do: there is no gap there, only the thread of shade behind them.
 */
export const front = (
  sketch: Sketch,
  { w: all, d }: Size,
  { handle }: Pick<Body, 'handle'>,
  [x, y, w, h]: [number, number, number, number],
) => {
  const isEnd = (side: number) => Math.abs(side) > all / 2 - 0.001
  const [left, right] = [isEnd(x) ? x : x + GAP / 2, isEnd(x + w) ? x + w : x + w - GAP / 2]
  return sketch
    .of('lacquer', PAINTED)
    .box([(left + right) / 2, y + h / 2, d / 2 - handle - DOOR / 2], [right - left, h - GAP, DOOR])
}

/** Three drawers on wheels, to go under a table. */
export const mobileDrawers: Draw = ({ size }) => {
  const { w, d, h } = size
  const body = { base: 0.058, lid: 0.016, handle: 0.014 }
  const sketch = new Sketch()
  const front2 = d / 2 - body.handle - DOOR
  const middle = (body.base + h - body.lid) / 2
  const tall = h - body.lid - body.base
  sketch
    .of('dark')
    .box(...backing([0, middle], [w - 0.024, tall - 0.008], front2 + DOOR))
    .of('lacquer', PAINTED)
    .box([0, middle, -d / 2 + (front2 + d / 2) / 2 - 0.004], [w, tall, front2 + d / 2 - 0.008])
    .box([0, h - body.lid / 2, 0], [w, body.lid, d])
  for (const x of BOTH) {
    for (const z of BOTH) {
      sketch
        .of('dark')
        .tube([x * (w / 2 - 0.05), 0.026, z * (d / 2 - 0.06)], 0.026, 0.03, {
          turn: [0, 0, Math.PI / 2],
        })
        .box([x * (w / 2 - 0.05), 0.05, z * (d / 2 - 0.06)], [0.045, 0.018, 0.045])
    }
  }
  let bottom = body.base
  for (const high of [0.215, 0.215, 0.096]) {
    front(sketch, size, body, [-w / 2, bottom, w, high])
    sketch
      .of('metal')
      .box([0, bottom + high - 0.035, d / 2 - body.handle / 2], [0.15, 0.01, body.handle])
    bottom += high
  }
  return sketch.tube([w / 2 - 0.045, bottom - 0.05, d / 2 - body.handle], 0.008, 0.006, {
    turn: [Math.PI / 2, 0, 0],
  })
}

/** Under the windows of half the offices of the world. What goes on it is seen, so its top is of wood. */
export const lowCabinet: Draw = ({ size }) => {
  const { w, d, h } = size
  const body = { base: 0.06, lid: 0.024, handle: 0.016 }
  const doors = 4
  const sketch = carcass(new Sketch(), size, body)
  const [wide, high] = [w / doors, h - body.lid - body.base]
  for (let i = 0; i < doors; i++) {
    const x = -w / 2 + i * wide
    front(sketch, size, body, [x, body.base, wide, high])
    // In pairs, with the handles together.
    const at = i % 2 === 0 ? x + wide - 0.045 : x + 0.045
    sketch.of('steel').box([at, h - 0.17, d / 2 - body.handle / 2], [0.012, 0.17, body.handle])
  }
  return sketch.of('oak').box([0, h - body.lid / 2, 0], [w, body.lid, d])
}

export const tallCabinet: Draw = ({ size }) => {
  const { w, d, h } = size
  const body = { base: 0.07, lid: 0.02, handle: 0.018 }
  const sketch = carcass(new Sketch(), size, body)
  sketch.box([0, h - body.lid / 2, -body.handle / 2], [w, body.lid, d - body.handle])
  const [wide, high] = [w / 2, h - body.lid - body.base]
  for (const side of BOTH) {
    front(sketch, size, body, [side < 0 ? -wide : 0, body.base, wide, high])
    sketch
      .of('steel')
      .box([side * 0.045, h * 0.53, d / 2 - body.handle / 2], [0.014, 0.42, body.handle])
  }
  return sketch.tube([0.045, h * 0.53 - 0.27, d / 2 - body.handle], 0.009, 0.008, {
    turn: [Math.PI / 2, 0, 0],
  })
}

/** Two rows of four, each with its vents, its number and its lock. */
export const lockers: Draw = ({ size }) => {
  const { w, d, h } = size
  const body = { base: 0.08, lid: 0.018, handle: 0.012 }
  const sketch = carcass(new Sketch(), size, body)
  sketch.box([0, h - body.lid / 2, -body.handle / 2], [w, body.lid, d - body.handle])
  const [columns, rows] = [4, 2]
  const [wide, high] = [w / columns, (h - body.lid - body.base) / rows]
  const face = d / 2 - body.handle
  for (let i = 0; i < columns; i++) {
    for (let j = 0; j < rows; j++) {
      const [x, y] = [-w / 2 + i * wide, body.base + j * high]
      const middle = x + wide / 2
      front(sketch, size, body, [x, y, wide, high])
      sketch.of('dark')
      for (let k = 0; k < 4; k++) {
        sketch.box([middle, y + high - 0.09 - k * 0.024, face + 0.001], [wide * 0.46, 0.008, 0.003])
      }
      sketch
        .of('metal')
        .box([middle, y + high - 0.215, face + 0.002], [0.06, 0.03, 0.004])
        .of('steel')
        .box(
          [x + wide - 0.05, y + high / 2 - 0.03, d / 2 - body.handle / 2],
          [0.026, 0.09, body.handle],
        )
    }
  }
  return sketch
}

const COVERS = [
  '#e9e5da',
  '#5f7a74',
  '#c3a15c',
  '#8b9aa3',
  '#3d4a4e',
  '#b7ab98',
  '#7d8f6f',
  '#a9745a',
]

/** Books, folders and boxes on five shelves, none of them quite the same as the next. */
export const openShelf: Draw = ({ size: { w, d, h } }) => {
  const [board, shelves] = [0.024, 5]
  const step = (h - board) / shelves
  const sketch = new Sketch().of('oak', { tint: true })
  for (let i = 0; i <= shelves; i++) {
    sketch.box([0, board / 2 + i * step, 0], [w - 2 * board, board, d])
  }
  for (const side of BOTH) sketch.box([side * (w / 2 - board / 2), h / 2, 0], [board, h, d])
  sketch
    .of('matte', { color: '#cfcac0' })
    .box([0, h / 2, -d / 2 + 0.005], [w - 0.04, h - 0.03, 0.008])

  const random = seeded(41)
  const pick = <T>(all: readonly T[]) => all[Math.floor(random() * all.length)] as T
  const [left, right] = [-w / 2 + board + 0.008, w / 2 - board - 0.008]
  for (let shelf = 0; shelf < shelves; shelf++) {
    const floor = board + shelf * step
    const room = step - board
    let x = left
    while (x < right - 0.05) {
      const kind = random()
      if (kind < 0.16) {
        x += 0.05 + random() * 0.07
        continue
      }
      if (kind < 0.3 && x < right - 0.27) {
        // A box for papers, with its label.
        const [wide, high] = [0.25, room * 0.6]
        const color = pick(['#d9d4c8', '#4d5b5d', '#b9a88a'])
        sketch
          .of('matte', { color })
          .box([x + wide / 2, floor + high / 2, 0.005], [wide - 0.008, high, d - 0.05])
          .of('matte', { color: '#f4f2ec' })
          .box([x + wide / 2, floor + high * 0.62, d / 2 - 0.019], [0.075, 0.035, 0.002])
        x += wide
        continue
      }
      // A run of books of the same collection, or of folders of the same year.
      const isFolder = kind > 0.72
      const color = pick(COVERS)
      const count = isFolder ? 2 + Math.floor(random() * 3) : 2 + Math.floor(random() * 5)
      for (let k = 0; k < count && x < right - 0.03; k++) {
        const wide = Math.min(right - x, isFolder ? 0.066 : 0.022 + random() * 0.026)
        const high = isFolder ? room * 0.86 : room * (0.56 + random() * 0.26)
        const deep = isFolder ? 0.27 : 0.17 + random() * 0.06
        const own = isFolder || random() > 0.35 ? color : pick(COVERS)
        const front = d / 2 - 0.022
        sketch
          .of('matte', { color: own })
          .box([x + wide / 2, floor + high / 2, front - deep / 2], [wide - 0.003, high, deep])
        if (isFolder) {
          sketch
            .of('matte', { color: '#f4f2ec' })
            .box(
              [x + wide / 2, floor + high * 0.68, front + 0.001],
              [wide * 0.55, high * 0.3, 0.002],
            )
        }
        x += wide
      }
    }
  }
  return sketch
}
