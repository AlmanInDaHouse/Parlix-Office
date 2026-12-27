import { type BufferGeometry, Color, Float32BufferAttribute } from 'three'
import { seeded } from '../../random.ts'
import { sheet, type Triple } from '../bodies.ts'
import { type Draw, Sketch } from '../sketch.ts'

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))
const THIN = 0.0025

interface Leaf {
  long: number
  wide: number
  /** Over the horizon: where it starts and where its tip points to. */
  rise: number
  fall: number
  /** Where along it is the widest: 0.5 is an oval, more is a spoon. */
  belly: number
  /** How much its two halves close over the rib. */
  fold: number
  parts?: number
}

/** It comes out along +z from the origin, on its stem, and bends as its weight asks for. */
function leaf({ long, wide, rise, fall, belly, fold, parts = 6 }: Leaf): BufferGeometry {
  const spine = (v: number): readonly [y: number, z: number, angle: number] => {
    let [y, z] = [0, 0]
    const steps = 12
    for (let i = 0; i < steps * v; i++) {
      const share = Math.min(1, steps * v - i) / steps
      const angle = rise + (fall - rise) * ((i + 0.5) / steps)
      y += Math.sin(angle) * share * long
      z += Math.cos(angle) * share * long
    }
    return [y, z, rise + (fall - rise) * v]
  }
  return sheet(
    (u, v) => {
      const [y, z, angle] = spine(v)
      const side = 2 * u - 1
      const t = v < belly ? v / belly : (1 - v) / (1 - belly)
      const half = (wide / 2) * Math.max(0.035, Math.sin((t * Math.PI) / 2) ** 0.8)
      const lift = Math.abs(side) * half * fold
      return [side * half, y + Math.cos(angle) * lift, z - Math.sin(angle) * lift]
    },
    // It ends in a thin edge, with nothing to draw between its two sides.
    (u) => THIN * (1 - Math.abs(2 * u - 1)),
    { across: 2, along: parts },
  )
}

/** Paints a leaf from its stem to its tip and from its rib to its edges. */
function shaded(
  geometry: BufferGeometry,
  { stem, tip, edge }: { stem: string; tip: string; edge: string },
): BufferGeometry {
  const uv = geometry.getAttribute('uv')
  const [wide, long] = [0, 1].map((axis) =>
    Math.max(...Array.from({ length: uv.count }, (_, i) => uv.getComponent(i, axis))),
  ) as [number, number]
  const [from, to, rim, color] = [new Color(stem), new Color(tip), new Color(edge), new Color()]
  const colors = Array.from({ length: uv.count }, (_, i) => {
    const side = Math.abs((2 * uv.getX(i)) / wide - 1)
    return color
      .copy(from)
      .lerp(to, uv.getY(i) / long)
      .lerp(rim, side ** 3)
      .toArray()
  }).flat()
  return geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
}

/** Thick round leaves over a glazed pot: the one that survives on any desk. */
export const smallPlant: Draw = ({ size: { w, h } }) => {
  const random = seeded(7)
  const pot = 0.115
  const sketch = new Sketch()
    .of('lacquer', { color: '#e7e2d6' })
    .lathe([
      [0, 0],
      [0.048, 0],
      [0.052, 0.006],
      [0.07, pot - 0.004],
      [0.069, pot],
      [0.062, pot],
      [0.061, pot - 0.014],
    ])
    .of('matte', { color: '#4a3d32' })
    .lathe([
      [0.062, pot - 0.014],
      [0, pot - 0.012],
    ])
    .of('leaf')
  const count = 17
  for (let i = 0; i < count; i++) {
    const share = i / (count - 1)
    const turn = i * GOLDEN_ANGLE + random() * 0.3
    const rise = 1.5 - 0.85 * share + random() * 0.15
    const blade = leaf({
      long: 0.2 - 0.075 * share + random() * 0.012,
      wide: 0.058 + random() * 0.014,
      rise,
      fall: rise - 0.65 - 0.95 * share,
      belly: 0.62,
      fold: 0.4,
      parts: 5,
    })
    const tone = random() > 0.5 ? '#7d9c62' : '#6b8c58'
    sketch.shape(
      shaded(blade, { stem: '#4c693f', tip: tone, edge: '#93ad74' }),
      [Math.sin(turn) * 0.016, pot - 0.016, Math.cos(turn) * 0.016],
      { turn: [0, turn, 0] },
    )
  }
  return sketch.fit(w / 2, h)
}

/** Blades that stand up with a pale edge, in a planter on wooden legs. */
export const mediumPlant: Draw = ({ size: { w, h } }) => {
  const random = seeded(19)
  const [low, rim, radius] = [0.12, 0.38, 0.165]
  const sketch = new Sketch().of('timber')
  for (let i = 0; i < 4; i++) {
    const turn = ((i + 0.5) / 4) * 2 * Math.PI
    const [sin, cos] = [Math.sin(turn), Math.cos(turn)]
    sketch.pipe(
      [
        [sin * (radius + 0.016), rim - 0.07, cos * (radius + 0.016)],
        [sin * (radius + 0.026), 0, cos * (radius + 0.026)],
      ],
      [0.013, 0.01],
    )
  }
  for (const turn of [Math.PI / 4, -Math.PI / 4]) {
    sketch.box([0, low - 0.014, 0], [2 * radius + 0.05, 0.022, 0.024], { turn: [0, turn, 0] })
  }
  sketch
    .of('matte', { color: '#cfcabd' })
    .lathe([
      [0, low],
      [radius - 0.014, low],
      [radius, low + 0.014],
      [radius, rim],
      [radius - 0.014, rim],
      [radius - 0.014, rim - 0.025],
    ])
    .of('matte', { color: '#4a3d32' })
    .lathe([
      [radius - 0.012, rim - 0.025],
      [0, rim - 0.02],
    ])
    .of('leaf')
  const count = 17
  for (let i = 0; i < count; i++) {
    const share = Math.sqrt(i / (count - 1))
    const turn = i * GOLDEN_ANGLE
    const long = (h - rim + 0.02) * (1 - 0.42 * share + random() * 0.08 * share)
    const rise = Math.PI / 2 - 0.05 - 0.3 * share
    const blade = leaf({
      long,
      wide: 0.058 + random() * 0.016,
      rise,
      fall: rise + 0.05 - random() * 0.12,
      belly: 0.55,
      fold: 0.5,
      parts: 5,
    })
    sketch.shape(
      shaded(blade, { stem: '#50694a', tip: '#6e8a5c', edge: '#bcbf7d' }),
      [Math.sin(turn) * 0.1 * share, rim - 0.022, Math.cos(turn) * 0.1 * share],
      { turn: [0, turn + (random() - 0.5) * 0.9, 0] },
    )
  }
  return sketch.fit(w / 2, h)
}

/** A small tree with leaves as big as a hand and a half. */
export const largePlant: Draw = ({ size: { w, h } }) => {
  const random = seeded(29)
  const rim = 0.4
  const sketch = new Sketch()
    .of('lacquer', { color: '#dcd6c8' })
    .lathe(
      [
        [0, 0],
        [0.135, 0],
        [0.145, 0.012],
        [0.185, rim - 0.012],
        [0.183, rim],
        [0.168, rim],
        [0.165, rim - 0.035],
      ],
      [0, 0, 0],
      { sides: 32 },
    )
    .of('matte', { color: '#4a3d32' })
    .lathe([
      [0.166, rim - 0.035],
      [0, rim - 0.028],
    ])
  // Two stems that lean away from each other, each with its leaves going round it.
  const stems: Triple[][] = [
    [
      [0.025, rim - 0.04, 0.01],
      [0.05, 0.8, -0.01],
      [0.03, 1.18, 0.02],
      [0.055, h - 0.24, 0.0],
    ],
    [
      [-0.03, rim - 0.04, -0.015],
      [-0.075, 0.75, 0.025],
      [-0.09, h - 0.62, 0.045],
    ],
  ]
  for (const stem of stems) {
    sketch.of('matte', { color: '#8b7459' }).pipe(stem, [0.016, 0.008], { bend: 0.16, sides: 7 })
  }
  sketch.of('leaf')
  stems.forEach((stem, which) => {
    const [tip, low] = [stem.at(-1) ?? [0, 0, 0], which === 0 ? 0.86 : 0.7]
    const count = which === 0 ? 21 : 12
    for (let i = 0; i < count; i++) {
      const share = i / (count - 1)
      const y = low + (tip[1] - low) * share
      const turn = i * GOLDEN_ANGLE + which * 1.7 + (random() - 0.5) * 0.35
      const rise = 0.35 + 1.05 * share ** 2.2 + random() * 0.15
      const size = 0.86 + random() * 0.24 - 0.12 * share
      const blade = leaf({
        long: 0.31 * size,
        wide: 0.185 * size,
        rise,
        fall: rise - 1.15 + 0.35 * share,
        belly: 0.66,
        fold: 0.22,
      })
      const young = share > 0.8
      sketch.shape(
        shaded(blade, {
          stem: young ? '#6c8a50' : '#48633f',
          tip: young ? '#86a466' : random() > 0.5 ? '#5f7e4d' : '#567447',
          edge: young ? '#7e9c60' : '#4d6a43',
        }),
        [tip[0] + (0.035 - tip[0]) * (1 - share) * 0.4, y, tip[2] * share],
        { turn: [0, turn, 0] },
      )
    }
  })
  return sketch.fit(w / 2, h)
}
