import type { PieceCategory, PieceSpec } from '../catalog/index.ts'
import { seeded } from '../random.ts'
import { type Drawing, Sketch, surface } from './sketch.ts'

/**
 * A sober volume for every piece, with its real measures and its material. They are the drawing of
 * spec 001: the final ones (spec 002) go in `registry.ts`, piece by piece, and replace these.
 */
type Draw = (spec: PieceSpec) => Sketch

const WHITE = '#e4e2dc'
const FABRIC = '#7c8a8b'
const TOP = 0.03
const LEG = 0.04

/** A table top on four legs with a rail between each pair. */
function table(sketch: Sketch, w: number, d: number, h: number, inset = 0.05): Sketch {
  const [x, z] = [w / 2 - inset - LEG / 2, d / 2 - inset - LEG / 2]
  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) {
      sketch.box([side * x, (h - TOP) / 2, end * z], [LEG, h - TOP, LEG])
    }
    sketch.box([side * x, h - TOP - 0.02, 0], [LEG * 0.7, LEG, 2 * z])
  }
  return sketch.box([0, h - TOP - 0.02, 0], [2 * x, LEG, LEG * 0.7])
}

const desk: Draw = ({ id, size: { w, d, h } }) => {
  if (id === 'desk.boss-200') {
    return new Sketch()
      .of('walnut', { tint: true })
      .box([0, h - 0.025, 0], [w, 0.05, d])
      .box([-w / 2 + 0.12, (h - 0.05) / 2, 0], [0.05, h - 0.05, d - 0.16])
      .box([w / 2 - 0.12, (h - 0.05) / 2, 0], [0.05, h - 0.05, d - 0.16])
      .box([0, h * 0.56, d / 2 - 0.2], [w - 0.3, h * 0.55, 0.025])
  }
  if (id === 'desk.reception-240') {
    return new Sketch()
      .of('oak', { tint: true })
      .box([0, h / 2, d / 2 - 0.03], [w, h, 0.06])
      .box([-w / 2 + 0.03, h / 2, -0.03], [0.06, h, d - 0.06])
      .box([w / 2 - 0.03, h / 2, -0.03], [0.06, h, d - 0.06])
      .of('lacquer', { color: WHITE })
      .box([0, h - 0.015, d / 2 - 0.16], [w - 0.12, 0.03, 0.2])
      .box([0, 0.725, -0.08], [w - 0.12, 0.03, d - 0.16])
  }
  const sketch = new Sketch().of('steel')
  if (id === 'desk.corner-160') {
    // The return is on the left hand of whoever sits at it, who looks towards +z.
    const deep = d / 2
    for (const [x, z] of [
      [-w / 2 + 0.07, d / 2 - 0.07],
      [w / 2 - 0.07, d / 2 - 0.07],
      [w / 2 - 0.07, 0.07],
      [w / 2 - 0.07 - deep + 0.14, -d / 2 + 0.07],
      [w / 2 - 0.07, -d / 2 + 0.07],
      [-w / 2 + 0.07, 0.07],
    ] as const) {
      sketch.box([x, (h - TOP) / 2, z], [LEG, h - TOP, LEG])
    }
    return sketch
      .of('oak', { tint: true })
      .box([0, h - TOP / 2, d / 4], [w, TOP, deep])
      .box([w / 2 - deep / 2, h - TOP / 2, -d / 4], [deep, TOP, deep])
  }
  table(sketch, w, d, h)
  sketch.of('oak', { tint: true })
  if (id === 'desk.bench-280') {
    return sketch
      .box([0, h - TOP / 2, d / 4], [w, TOP, d / 2 - 0.006])
      .box([0, h - TOP / 2, -d / 4], [w, TOP, d / 2 - 0.006])
  }
  return sketch.box([0, h - TOP / 2, 0], [w, TOP, d])
}

const tables: Draw = ({ id, size: { w, d, h } }) => {
  if (id === 'table.round-120') {
    return new Sketch()
      .of('steel')
      .tube([0, 0.015, 0], 0.3, 0.03)
      .tube([0, h / 2, 0], 0.045, h - TOP)
      .of('oak', { tint: true })
      .tube([0, h - TOP / 2, 0], w / 2, TOP)
  }
  const sketch = table(new Sketch().of('steel'), w, d, h, w > 2 ? 0.28 : 0.06)
  return sketch.of('oak', { tint: true }).box([0, h - TOP / 2, 0], [w, TOP, d])
}

const seat: Draw = (spec) => {
  const { id, size, seat: height } = spec
  const { w, d, h } = size
  const top = height ?? h / 2
  const fabric = { color: FABRIC, tint: true }
  if (id.startsWith('sofa') || id.startsWith('armchair')) {
    const arm = id.startsWith('sofa') ? 0.16 : 0.13
    const seats = id === 'sofa.three' ? 3 : id === 'sofa.two' ? 2 : 1
    const wide = (w - 2 * arm) / seats
    const sketch = new Sketch()
      .of('steel')
      .box([0, 0.05, 0], [w - 0.16, 0.1, d - 0.16])
      .of('fabric', fabric)
      .cushion([0, 0.2, 0], [w, 0.22, d], 0.05)
      .cushion([0, (h + 0.1) / 2, -d / 2 + 0.1], [w, h - 0.1, 0.2], 0.07)
      .cushion([-w / 2 + arm / 2, 0.35, 0.03], [arm, 0.5, d - 0.06], 0.06)
      .cushion([w / 2 - arm / 2, 0.35, 0.03], [arm, 0.5, d - 0.06], 0.06)
    for (let i = 0; i < seats; i++) {
      const x = -w / 2 + arm + wide * (i + 0.5)
      sketch.cushion([x, top - 0.07, 0.08], [wide - 0.01, 0.16, d - 0.24], 0.05)
    }
    return sketch
  }
  if (id === 'stool.high') {
    return new Sketch()
      .of('steel')
      .tube([0, 0.012, 0], w / 2 - 0.01, 0.024)
      .tube([0, top / 2, 0], 0.022, top)
      .tube([0, 0.3, 0], 0.13, 0.018)
      .of('fabric', fabric)
      .tube([0, top + 0.005, 0], [0.17, 0.155], 0.05)
  }
  if (id === 'chair.meeting') {
    const sketch = new Sketch().of('steel')
    for (const side of [-1, 1]) {
      for (const end of [-1, 1]) {
        sketch.tube([side * 0.2, top / 2, end * 0.19], 0.012, top)
      }
    }
    return sketch
      .of('fabric', fabric)
      .cushion([0, top - 0.025, 0.02], [0.48, 0.055, 0.46], 0.025)
      .cushion([0, top + 0.21, -0.225], [0.46, h - top - 0.06, 0.045], 0.02, {
        turn: [-0.12, 0, 0],
      })
  }
  // On wheels: five feet, a column, and a back that leans a little.
  const sketch = new Sketch().of('steel')
  const reach = w / 2 - 0.04
  for (let i = 0; i < 5; i++) {
    const turn = (i / 5) * 2 * Math.PI + Math.PI / 10
    const [sin, cos] = [Math.sin(turn), Math.cos(turn)]
    sketch.box([(sin * reach) / 2, 0.075, (cos * reach) / 2], [0.045, 0.03, reach], {
      turn: [0, turn, 0],
    })
    sketch.ball([sin * reach, 0.03, cos * reach], [0.03, 0.03, 0.03])
  }
  const back = h - top - 0.1
  return sketch
    .tube([0, top / 2, 0], 0.028, top - 0.1)
    .box([0, top + 0.1, -0.235], [0.06, 0.3, 0.02], { turn: [-0.08, 0, 0] })
    .of('fabric', fabric)
    .cushion([0, top - 0.03, 0.01], [0.49, 0.075, 0.47], 0.035)
    .cushion([0, top + 0.1 + back / 2, -0.24], [0.45, back, 0.06], 0.03, { turn: [-0.1, 0, 0] })
    .of('dark')
    .box([-0.27, top + 0.19, 0], [0.05, 0.025, 0.25])
    .box([0.27, top + 0.19, 0], [0.05, 0.025, 0.25])
    .box([-0.27, top + 0.08, -0.03], [0.025, 0.2, 0.05])
    .box([0.27, top + 0.08, -0.03], [0.025, 0.2, 0.05])
}

/** A cabinet of so many doors, with a dark gap between them, which is what tells its scale. */
function cabinet(sketch: Sketch, spec: PieceSpec, columns: number, rows: number): Sketch {
  const { w, d, h } = spec.size
  const gap = 0.008
  const base = 0.05
  sketch.of('dark').box([0, h / 2, -0.002], [w - 0.03, h - 0.03, d - 0.03])
  sketch.of('lacquer', { color: WHITE, tint: true })
  // The back is seen too: against the front walls it is the side that looks at the camera.
  sketch.box([0, h / 2, -d / 2 + 0.005], [w - 0.002, h - 0.002, 0.01])
  const [wide, high] = [w / columns, (h - base) / rows]
  for (let i = 0; i < columns; i++) {
    for (let j = 0; j < rows; j++) {
      const [x, y] = [(i + 0.5) * wide - w / 2, base + (j + 0.5) * high]
      sketch.box([x, y, d / 2 - 0.01], [wide - gap, high - gap, 0.02])
    }
  }
  return sketch
    .box([-w / 2 + 0.009, h / 2, -0.011], [0.018, h, d - 0.022])
    .box([w / 2 - 0.009, h / 2, -0.011], [0.018, h, d - 0.022])
    .box([0, h - 0.009, -0.001], [w, 0.018, d - 0.002])
}

const storage: Draw = (spec) => {
  const { w, d, h } = spec.size
  if (spec.id === 'shelf.open-100') {
    const sketch = new Sketch().of('oak', { tint: true })
    const shelves = 5
    for (let i = 0; i <= shelves; i++) {
      sketch.box([0, 0.0125 + (i / shelves) * (h - 0.025), 0], [w - 0.05, 0.025, d])
    }
    return sketch
      .box([-w / 2 + 0.0125, h / 2, 0], [0.025, h, d])
      .box([w / 2 - 0.0125, h / 2, 0], [0.025, h, d])
      .of('lacquer', { color: '#cfccc4' })
      .box([0, h / 2, -d / 2 + 0.006], [w - 0.05, h - 0.03, 0.01])
      .shape(books(w, d, h, shelves))
  }
  if (spec.id === 'locker.four') return cabinet(new Sketch(), spec, 4, 2)
  if (spec.id === 'drawers.mobile') return cabinet(new Sketch(), spec, 1, 3)
  return cabinet(new Sketch(), spec, Math.round(w / 0.5), 1)
}

/** Files standing on the shelves, in blocks: from the distance of the camera, that is what they are. */
function books(w: number, d: number, h: number, shelves: number) {
  const random = seeded(41)
  const sketch = new Sketch().of('lacquer')
  const step = (h - 0.025) / shelves
  for (let i = 1; i < shelves; i++) {
    for (let x = -w / 2 + 0.05; x < w / 2 - 0.16; ) {
      const wide = 0.05 + random() * 0.09
      const high = step * (0.55 + random() * 0.28)
      if (random() > 0.22) {
        sketch.box(
          [x + wide / 2, i * step + 0.025 + high / 2, -0.02],
          [wide - 0.006, high, d * 0.66],
        )
      }
      x += wide
    }
  }
  const [solid] = sketch.draw().solids
  if (!solid) throw new Error('Una estantería sin libros no debería poder pasar')
  return solid.geometry
}

const device: Draw = ({ id, size: { w, d, h } }) => {
  const sketch = new Sketch()
  switch (id) {
    case 'device.monitor-27':
    case 'device.monitor-dual': {
      const screens = id === 'device.monitor-dual' ? 2 : 1
      const wide = w / screens - (screens > 1 ? 0.01 : 0)
      const high = 0.36
      for (let i = 0; i < screens; i++) {
        const x = (i - (screens - 1) / 2) * (wide + 0.02)
        const place = { turn: [0, screens > 1 ? (i === 0 ? 0.12 : -0.12) : 0, 0] as const }
        sketch
          .of('dark')
          .box([x, h - high / 2, -0.01], [wide, high, 0.025], place)
          .of('screen')
          .shape(screen(wide - 0.02, high - 0.02), [x, h - high / 2, 0.005], place)
      }
      return sketch
        .of('metal')
        .box([0, 0.006, -0.01], [0.24, 0.012, d - 0.03])
        .box([0, (h - high / 2) / 2, -0.045], [0.05, h - high / 2, 0.02])
    }
    case 'device.laptop':
      return sketch
        .of('metal')
        .box([0, 0.009, 0.04], [w, 0.018, 0.22])
        .box([0, 0.125, -0.1], [w, 0.215, 0.01], { turn: [-0.24, 0, 0] })
        .of('dark')
        .box([0, 0.0185, 0.015], [w - 0.04, 0.002, 0.1])
        .of('screen')
        .shape(screen(w - 0.02, 0.195), [0, 0.127, -0.093], { turn: [-0.24, 0, 0] })
    case 'device.screen-65':
      return sketch
        .of('dark')
        .box([0, h / 2, 0], [w, h, 0.05])
        .of('screen')
        .shape(screen(w - 0.03, h - 0.03), [0, h / 2, 0.027])
    case 'device.tower':
      return sketch
        .of('dark')
        .box([0, h / 2, 0], [w, h, d])
        .of('light')
        .box([w * 0.25, h - 0.06, d / 2], [0.012, 0.012, 0.004])
    case 'device.phone':
      return sketch
        .of('dark')
        .box([0, 0.045, 0], [w, 0.02, d - 0.03], { turn: [0.42, 0, 0] })
        .cushion([-w / 2 + 0.03, 0.085, 0], [0.045, 0.035, d - 0.02], 0.015, { turn: [0.42, 0, 0] })
    case 'device.printer':
      return sketch
        .of('lacquer', { color: '#dcdcd8' })
        .box([0, 0.3, 0], [w, 0.6, d])
        .box([0, 0.86, -0.02], [w, 0.3, d - 0.04])
        .of('dark')
        .box([0, 0.655, -0.04], [w - 0.04, 0.12, d - 0.1])
        .box([0, h - 0.055, -0.04], [w - 0.02, 0.1, d - 0.1])
        .box([0, 0.3, d / 2], [w - 0.04, 0.006, 0.004])
        .of('screen')
        .shape(screen(0.16, 0.09), [w / 2 - 0.12, 1.045, d / 2 - 0.05], { turn: [-0.7, 0, 0] })
    case 'device.rack-42u':
      return rack(sketch, { w, d, h })
    case 'device.access-point':
      return sketch
        .of('lacquer', { color: '#f0f0ec' })
        .tube([0, h / 2, 0], w / 2, d - 0.01, { turn: [Math.PI / 2, 0, 0] })
        .of('light')
        .tube([0, h / 2, d / 2 - 0.004], 0.012, 0.004, { turn: [Math.PI / 2, 0, 0] })
    default:
      return sketch.of('dark').box([0, h / 2, 0], [w, h, d])
  }
}

/** Heights of what is mounted in the rack, in units of 44.5 mm, from the floor up. */
const MOUNTED = [4, 2, 2, 1, 1, 2, 4, 2, 1, 2, 2, 1, 4, 1, 2, 2, 1, 1, 2, 1, 2, 1]
const UNIT = 0.0445

/**
 * Perforated doors in front and behind, so that whichever way it is turned the camera sees what it
 * holds: machines one over the other, and their pilot lights.
 */
function rack(sketch: Sketch, { w, d, h }: PieceSpec['size']) {
  const [wall, sill, lintel] = [0.035, 0.09, h - 0.06]
  const [middle, high] = [(sill + lintel) / 2, lintel - sill]
  sketch
    .of('lacquer', { color: '#697175' })
    .box([0, sill / 2, 0], [w - 0.03, sill, d - 0.03])
    .box([0, (h + lintel) / 2, 0], [w, h - lintel, d])
  for (const side of [-1, 1]) {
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
    for (const side of [-1, 1]) {
      for (let k = 0; k <= i % 3; k++) {
        sketch.box([side * (0.2 - k * 0.04), y, side * back], [0.026, 0.016, 0.006])
      }
    }
    bottom += tall
  })

  sketch.of('steel')
  for (const z of [-0.24, 0.04]) sketch.tube([0, h + 0.002, z], 0.11, 0.004)
  sketch.box([0, h + 0.002, 0.34], [w - 0.2, 0.004, 0.08])
  for (const side of [-1, 1]) sketch.box([side * (w / 2), middle, 0], [0.003, 0.01, d - 0.06])

  sketch.of('perforated')
  for (const side of [-1, 1]) {
    sketch.box([0, middle, side * (d / 2 - 0.004)], [w - 2 * wall, high, 0.004])
  }
  return sketch
}

/** A screen is a rectangle that gives light: its picture goes from corner to corner. */
function screen(width: number, height: number) {
  const [x, y] = [width / 2, height / 2]
  const geometry = surface(
    [
      [-x, -y, 0],
      [x, -y, 0],
      [x, y, 0],
      [-x, y, 0],
    ],
    [0, 1, 2, 0, 2, 3],
  )
  geometry.getAttribute('uv').array.set([0, 0, 1, 0, 1, 1, 0, 1])
  return geometry
}

const kitchen: Draw = (spec) => {
  const { w, d, h } = spec.size
  switch (spec.id) {
    case 'kitchen.counter-240':
      return cabinet(new Sketch(), { ...spec, size: { w, d: d - 0.02, h: h - 0.04 } }, 4, 1)
        .of('stone')
        .box([0, h - 0.02, 0], [w, 0.04, d])
        .of('steel')
        .box([w * 0.22, h + 0.0005, 0], [0.5, 0.004, 0.38])
        .of('metal')
        .tube([w * 0.22, h - 0.0, -d / 2 + 0.07], 0.012, 0.001)
    case 'kitchen.coffee-machine':
      return new Sketch()
        .of('dark')
        .box([0, h / 2, -0.06], [w, h, d - 0.12])
        .box([0, h - 0.06, 0.05], [w, 0.12, d - 0.12])
        .of('metal')
        .box([0, 0.02, 0.05], [w, 0.04, d - 0.12])
        .box([0, h - 0.005, -0.02], [w - 0.03, 0.01, d - 0.06])
        .of('lacquer', { color: '#f4f2ee' })
        .tube([0, 0.085, 0.1], [0.03, 0.04], 0.08)
    case 'kitchen.fridge':
      return new Sketch()
        .of('metal')
        .box([0, h * 0.68, 0.01], [w, h * 0.64 - 0.01, d - 0.02])
        .box([0, h * 0.18 + 0.01, 0.01], [w, h * 0.36 - 0.03, d - 0.02])
        .of('dark')
        .box([0, h / 2, -0.01], [w - 0.02, h - 0.02, d - 0.03])
        .box([-w / 2 + 0.05, h * 0.62, d / 2 - 0.004], [0.018, 0.4, 0.008])
    default:
      return new Sketch()
        .of('lacquer', { color: '#e8e8e4' })
        .box([0, 0.36, 0], [w, 0.72, d])
        .of('dark')
        .box([0, 0.55, d / 2 - 0.004], [w - 0.08, 0.16, 0.01])
        .of('water')
        .tube([0, 0.925, 0], [0.12, 0.135], 0.35)
        .tube([0, 0.735, 0], [0.05, 0.1], 0.03)
  }
}

const LEAVES = ['#5d7a4c', '#6f8c58', '#4e6b45', '#82995f']

/** A plant in a pot: narrow leaves that come out of the middle and bend with their own weight. */
function plant(spec: PieceSpec, pot: number, count: number): Sketch {
  const { w, h } = spec.size
  const random = seeded(Math.round(w * 1000))
  const sketch = new Sketch()
    .of('lacquer', { color: '#d9d4c9' })
    .tube([0, pot / 2, 0], [w * 0.2, w * 0.27], pot)
  sketch.of('dark').tube([0, pot - 0.004, 0], w * 0.25, 0.012)
  const reach = w / 2
  for (let i = 0; i < count; i++) {
    const turn = i * 2.39996 + random() * 0.4
    // The first ones stand up in the middle and the last ones fall over the rim.
    const lean = (i / (count - 1)) ** 0.65
    const height = (h - pot) * (1 - 0.55 * lean ** 1.4)
    const wide = Math.min(0.17, w * 0.2) * (0.75 + random() * 0.5)
    sketch.of('leaf', { color: LEAVES[i % LEAVES.length] })
    sketch.shape(leaf(height, wide, reach * (0.16 + 0.84 * lean), 0.3 + 1.3 * lean), [0, pot, 0], {
      turn: [0, turn, 0],
    })
  }
  return sketch
}

/** Rises up to `height` and bends outwards, along +z, without going further than `reach`. */
function leaf(height: number, width: number, reach: number, bend: number) {
  const steps = 6
  const points: [number, number, number][] = []
  const triangles: number[] = []
  const peak = bend <= 1 ? 1 : (1 + bend) ** 2 / (4 * bend)
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const y = (height * (t * (1 + bend) - bend * t * t)) / peak
    const z = reach * t ** 1.6
    const half = (width / 2) * Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.88)) ** 0.8
    // Folded along the middle, so that each half takes the light in its own way.
    points.push([-half, y + half * 0.35, z], [0, y, z], [half, y + half * 0.35, z])
    if (i === steps) continue
    const a = i * 3
    triangles.push(a, a + 1, a + 4, a, a + 4, a + 3, a + 1, a + 2, a + 5, a + 1, a + 5, a + 4)
  }
  return surface(points, triangles)
}

const decor: Draw = (spec) => {
  const { w, d, h } = spec.size
  switch (spec.id) {
    case 'plant.small':
      return plant(spec, 0.11, 9)
    case 'plant.medium':
      return plant(spec, 0.3, 14)
    case 'plant.large':
      return plant(spec, 0.42, 22)
    case 'decor.rug-300':
      return new Sketch()
        .of('fabric', { color: '#a9a294', tint: true })
        .box([0, h / 2, 0], [w, h, d])
    case 'decor.screen-160':
      return new Sketch()
        .of('fabric', { color: '#8d9a94', tint: true })
        .cushion([0, h / 2 + 0.04, 0], [w, h - 0.08, d - 0.012], 0.018)
        .of('steel')
        .box([-w / 2 + 0.2, 0.02, 0], [0.04, 0.04, d])
        .box([w / 2 - 0.2, 0.02, 0], [0.04, 0.04, d])
    case 'decor.booth':
      return new Sketch()
        .of('fabric', { color: '#76857f', tint: true })
        .box([-w / 2 + 0.04, h / 2, 0], [0.08, h, d])
        .box([w / 2 - 0.04, h / 2, 0], [0.08, h, d])
        .box([0, h / 2, -d / 2 + 0.04], [w - 0.16, h, 0.08])
        .of('dark')
        .box([0, h - 0.05, 0.04], [w - 0.16, 0.1, d - 0.08])
        .box([0, 0.02, 0.04], [w - 0.16, 0.04, d - 0.08])
        .of('oak')
        .box([0, 0.45, -d / 2 + 0.28], [w - 0.16, 0.06, 0.4])
        .of('glass')
        .box([0, h / 2 - 0.03, d / 2 - 0.02], [w - 0.17, h - 0.16, 0.012])
    case 'decor.whiteboard-180':
      return new Sketch()
        .of('metal')
        .box([0, h / 2, -0.012], [w, h, d - 0.03])
        .box([0, 0.03, 0.012], [w * 0.5, 0.012, d - 0.03])
        .of('lacquer', { color: '#f7f7f4' })
        .box([0, h / 2, 0.006], [w - 0.03, h - 0.03, 0.008])
    case 'decor.picture-90':
      return new Sketch()
        .of('oak')
        .box([0, h / 2, -0.004], [w, h, d - 0.012])
        .of('lacquer', { color: '#f3f0e8' })
        .box([0, h / 2, 0.012], [w - 0.04, h - 0.04, 0.004])
        .of('lacquer', { color: '#6f8b86', tint: true })
        .box([-w * 0.1, h * 0.46, 0.015], [w * 0.42, h * 0.5, 0.003])
    case 'decor.coat-stand': {
      const sketch = new Sketch()
        .of('steel')
        .tube([0, 0.012, 0], w * 0.46, 0.024)
        .tube([0, h / 2, 0], 0.016, h)
      for (let i = 0; i < 4; i++) {
        const turn = (i / 4) * 2 * Math.PI
        const at = [Math.sin(turn) * 0.09, h - 0.12, Math.cos(turn) * 0.09] as const
        sketch.tube(at, 0.009, 0.22, { turn: [0.9 * Math.cos(turn), 0, -0.9 * Math.sin(turn)] })
      }
      return sketch
    }
    case 'decor.bin':
      return new Sketch().of('dark').tube([0, h / 2, 0], [w * 0.4, w / 2], h)
    default:
      return neutral(spec)
  }
}

const lamp: Draw = ({ id, size: { w, d, h } }) => {
  if (id === 'lamp.desk') {
    return new Sketch()
      .of('dark')
      .tube([0, 0.01, -d / 2 + 0.09], 0.085, 0.02)
      .tube([0, h / 2, -d / 2 + 0.09], 0.01, h - 0.02)
      .box([0, h - 0.015, 0.02], [0.03, 0.02, d - 0.12])
      .of('lampshade')
      .box([0, h - 0.03, d / 2 - 0.1], [0.07, 0.014, 0.19])
  }
  return new Sketch()
    .of('steel')
    .tube([0, 0.012, 0], 0.14, 0.024)
    .tube([0, h * 0.42, 0], 0.012, h * 0.82)
    .of('lampshade')
    .tube([0, h - 0.17, 0], [w / 2, w * 0.36], 0.34)
}

/** What this version does not know is never lost: it shows its place and its size. */
const neutral: Draw = ({ size: { w, d, h } }) =>
  new Sketch().of('lacquer', { color: '#c9c8c2', tint: true }).box([0, h / 2, 0], [w, h, d])

const BY_CATEGORY: Record<PieceCategory, Draw> = {
  desk,
  seat,
  table: tables,
  storage,
  device,
  kitchen,
  decor,
  light: lamp,
  figure: neutral,
}

export const volumeOf = (spec: PieceSpec): Drawing => BY_CATEGORY[spec.category](spec).draw()
