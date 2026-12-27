import { board, disc } from '../bodies.ts'
import { type Draw, Sketch } from '../sketch.ts'

const BOTH = [-1, 1] as const
const WOOD = { tint: true }

/** On two or three feet along the middle, so that there is room for knees on every side. */
export const meetingTable: Draw = ({ size: { w, d, h } }) => {
  const thick = 0.032
  const feet = w > 3 ? [-1, 0, 1] : BOTH
  const sketch = new Sketch()
  for (const foot of feet) {
    const x = foot * (w / 2 - 0.5)
    sketch
      .of('steel')
      .prism(board(0.09, d - 0.42, 0.03), [x, 0.022, 0], 0.022)
      .box([x, (h - thick) / 2, 0], [0.05, h - thick, 0.34])
      .box([x, h - thick - 0.014, 0], [0.09, 0.028, d - 0.36])
  }
  sketch.box([0, h - thick - 0.03, 0], [w - 1, 0.05, 0.06])
  // Lids for the plugs, flush with the top.
  for (const x of w > 3 ? [-0.75, 0.75] : [0]) {
    sketch
      .of('metal')
      .prism(board(0.34, 0.13, 0.012), [x, h + 0.002, 0], 0.003)
      .of('dark')
      .prism(board(0.31, 0.1, 0.008), [x, h + 0.0035, 0], 0.003)
      .box([x, h + 0.0036, 0], [0.31, 0.001, 0.004])
  }
  return sketch.of('oak', WOOD).prism(board(w, d, 0.06, 6), [0, h, 0], thick)
}

/** A single foot that opens like a trumpet. */
export const roundTable: Draw = ({ size: { w, h } }) => {
  const thick = 0.026
  const under = h - thick
  return new Sketch()
    .of('lacquer', { color: '#e9e7e1' })
    .lathe(
      [
        [0, 0],
        [0.29, 0],
        [0.29, 0.007],
        [0.24, 0.018],
        [0.13, 0.05],
        [0.06, 0.13],
        [0.042, 0.26],
        [0.042, 0.42],
        [0.06, 0.55],
        [0.12, under - 0.04],
        [0.2, under - 0.004],
        [0.2, under],
        [0, under],
      ],
      [0, 0, 0],
      { sides: 36 },
    )
    .of('oak', WOOD)
    .prism(disc(w / 2, 56), [0, h, 0], thick)
}

/** To stand at, or to sit on a stool with the feet on the rail. */
export const highTable: Draw = ({ size: { w, d, h } }) => {
  const thick = 0.034
  const under = h - thick
  const [x, z] = [w / 2 - 0.1, d / 2 - 0.09]
  const sketch = new Sketch().of('steel')
  for (const side of BOTH) {
    for (const end of BOTH) {
      sketch.box([side * x, under / 2, end * z], [0.04, under, 0.04])
      sketch.box([0, 0.24, end * z], [2 * x, 0.028, 0.028])
    }
    sketch.box([side * x, under - 0.02, 0], [0.04, 0.04, 2 * z])
    sketch.box([side * x, 0.24, 0], [0.028, 0.028, 2 * z])
  }
  return sketch.of('oak', WOOD).prism(board(w, d, 0.02), [0, h, 0], thick)
}

/** With a shelf underneath, where magazines end up. */
export const coffeeTable: Draw = ({ size: { w, d, h } }) => {
  const thick = 0.024
  const [x, z] = [w / 2 - 0.09, d / 2 - 0.09]
  const sketch = new Sketch().of('steel')
  for (const side of BOTH) {
    for (const end of BOTH) {
      sketch.pipe(
        [
          [side * (x - 0.02), h - thick, end * (z - 0.02)],
          [side * (x + 0.02), 0, end * (z + 0.02)],
        ],
        0.0095,
      )
    }
  }
  return sketch
    .prism(board(w - 0.2, d - 0.2, 0.06), [0, 0.15, 0], 0.012)
    .of('matte', { color: '#d8d2c4' })
    .box([-0.17, 0.158, 0.02], [0.21, 0.016, 0.28], { turn: [0, 0.16, 0] })
    .of('matte', { color: '#8fa39c' })
    .box([-0.165, 0.17, 0.01], [0.2, 0.009, 0.27], { turn: [0, -0.1, 0] })
    .of('oak', WOOD)
    .prism(board(w, d, 0.09, 6), [0, h, 0], thick)
}
