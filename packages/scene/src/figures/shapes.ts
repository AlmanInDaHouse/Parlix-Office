import {
  BufferGeometry,
  Float32BufferAttribute,
  Matrix4,
  SphereGeometry,
  TorusGeometry,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { AGENT, buildOf } from './body.ts'

/** A slice of a body: its height and how far it goes to the sides, and to the front and the back. */
type Ring = readonly [y: number, side: number, depth: number, forward?: number]

/** Skin over a pile of slices, closed at both ends. That is all a scale figure is made of. */
function loft(rings: readonly Ring[], sides = 14, square = 2): BufferGeometry {
  const points: number[] = []
  const faces: number[] = []
  for (const [y, side, depth, forward = 0] of rings) {
    for (let i = 0; i < sides; i++) {
      const turn = (i / sides) * 2 * Math.PI
      const round = (value: number) => Math.sign(value) * Math.abs(value) ** (2 / square)
      points.push(round(Math.sin(turn)) * side, y, round(Math.cos(turn)) * depth + forward)
    }
  }
  rings.slice(1).forEach((_, ring) => {
    for (let i = 0; i < sides; i++) {
      const [a, b] = [ring * sides + i, ring * sides + ((i + 1) % sides)]
      faces.push(a, b, a + sides, b, b + sides, a + sides)
    }
  })
  const cap = (ring: number, isTop: boolean) => {
    const [y = 0, , , forward = 0] = rings[ring] ?? [0, 0, 0]
    const middle = points.length / 3
    points.push(0, y, forward)
    for (let i = 0; i < sides; i++) {
      const [a, b] = [ring * sides + i, ring * sides + ((i + 1) % sides)]
      faces.push(...(isTop ? [a, b, middle] : [b, a, middle]))
    }
  }
  cap(0, false)
  cap(rings.length - 1, true)
  return shape(points, faces)
}

function shape(points: number[], faces: number[]): BufferGeometry {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3))
  geometry.setIndex(faces)
  geometry.computeVertexNormals()
  return geometry
}

/** A bone with its flesh, going up from its first joint. Each joint is round, so it can bend. */
function limb(length: number, from: number, to: number, swell = 0): BufferGeometry {
  const rings: Ring[] = []
  const ring = (y: number, r: number) => rings.push([y, r, r])
  for (const turn of [0.25, 0.65]) {
    ring(-from * Math.cos((turn * Math.PI) / 2), from * Math.sin((turn * Math.PI) / 2))
  }
  // What goes straight from one end to the other needs nothing in between.
  for (const t of swell > 0 ? [0, 0.35, 0.7, 1] : [0, 1]) {
    ring(length * t, from + (to - from) * t + swell * Math.sin(Math.PI * Math.min(1, t * 1.35)))
  }
  for (const turn of [0.65, 0.25]) {
    ring(length + to * Math.cos((turn * Math.PI) / 2), to * Math.sin((turn * Math.PI) / 2))
  }
  return loft(rings, 10)
}

function headOf([side, height, depth]: readonly [number, number, number], jaw: number) {
  const rings: Ring[] = []
  for (let i = 0; i <= 10; i++) {
    const turn = 0.06 + (i / 10) * 0.88
    const y = -Math.cos(turn * Math.PI)
    const r = Math.sin(turn * Math.PI)
    // Narrower towards the chin, which also comes a little forward.
    const slim = y < 0 ? 1 - jaw * y * y : 1
    rings.push([y * height, r * side * slim, r * depth * slim, y < 0 ? 0.12 * jaw * depth * -y : 0])
  }
  return loft(rings, 16)
}

const smooth = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)))
  return t * t * (3 - 2 * t)
}

/**
 * A head of hair: a shell a little bigger than the head, from the crown down to a hairline that
 * depends on where one looks. `front`, `side` and `back` are heights, with the head going from 1 to -1.
 */
function hair(
  volume: number,
  { front, side, back }: { front: number; side: number; back: number },
  curl = 0,
): BufferGeometry {
  const [rx, ry, rz] = buildOf('regular').head
  const [columns, rows] = [20, 9]
  const points: number[] = []
  const faces: number[] = []
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i < columns; i++) {
      const turn = (i / columns) * 2 * Math.PI
      const away = Math.abs(turn > Math.PI ? turn - 2 * Math.PI : turn)
      const line =
        front + (side - front) * smooth(0.75, 1.25, away) + (back - side) * smooth(1.6, 2.5, away)
      // The last row turns inwards, under the skin, so that no edge is left in the air.
      const t = Math.min(1, j / (rows - 1))
      const y = 0.995 - (0.995 - line) * t ** 0.8
      const falls = y < 0 && line < -0.8
      const r = falls ? 1 - 0.1 * smooth(-0.6, -2.2, y) : Math.sqrt(Math.max(0, 1 - y * y))
      const wave = 1 + curl * Math.sin(turn * 5 + j * 2.1) * Math.cos(j * 1.7 + turn * 2)
      const size = j > rows - 1 ? 0.8 : volume * wave
      points.push(
        Math.sin(turn) * r * rx * size,
        y * ry * (y > 0 ? size : 1),
        Math.cos(turn) * r * rz * size - 0.004,
      )
      if (j === rows) continue
      const [a, b] = [j * columns + i, j * columns + ((i + 1) % columns)]
      faces.push(a, a + columns, b, b, a + columns, b + columns)
    }
  }
  return shape(points, faces)
}

const SHORT = { front: 0.5, side: 0.02, back: -0.5 }

function withBun(): BufferGeometry {
  const [, ry, rz] = buildOf('regular').head
  const bun = new SphereGeometry(0.042, 10, 7)
  bun.deleteAttribute('uv')
  bun.translate(0, ry * 0.62, -rz * 1.12)
  return merged([hair(1.045, { front: 0.52, side: 0.06, back: -0.42 }), bun])
}

function glasses(): BufferGeometry {
  const [, , rz] = buildOf('regular').head
  const lens = (side: number) => {
    const ring = new TorusGeometry(0.0255, 0.0042, 5, 14)
    ring.deleteAttribute('uv')
    ring.applyMatrix4(new Matrix4().makeRotationY(side * 0.28))
    return ring.translate(side * 0.033, 0.012, rz * 0.985)
  }
  return merged([lens(1), lens(-1)])
}

/** The white V of a shirt between the lapels of a jacket, laid over the chest. */
function shirtFront(): BufferGeometry {
  const rows: [y: number, half: number, z: number][] = [
    [0.505, 0.05, 0.068],
    [0.45, 0.046, 0.101],
    [0.38, 0.033, 0.119],
    [0.3, 0.017, 0.121],
    [0.23, 0.002, 0.114],
  ]
  const points = rows.flatMap(([y, half, z]) => [
    -half,
    y,
    z - half * 0.14,
    half,
    y,
    z - half * 0.14,
  ])
  const faces = rows
    .slice(1)
    .flatMap((_, i) => [2 * i, 2 * i + 2, 2 * i + 1, 2 * i + 1, 2 * i + 2, 2 * i + 3])
  return shape(points, faces)
}

/** A shoe seen from its ankle, with the sole on the floor and the tip forward. */
function shoe(ankle: number): BufferGeometry {
  const slice = (z: number, half: number, height: number): Ring => [
    z,
    half,
    height / 2,
    // The slices are drawn lying down: what was forward becomes down.
    ankle - height / 2,
  ]
  const geometry = loft(
    [
      slice(-0.075, 0.018, 0.04),
      slice(-0.066, 0.034, 0.075),
      slice(-0.02, 0.04, 0.098),
      slice(0.04, 0.041, 0.09),
      slice(0.1, 0.046, 0.062),
      slice(0.15, 0.042, 0.046),
      slice(0.178, 0.022, 0.03),
    ],
    12,
    2.8,
  )
  return geometry.applyMatrix4(new Matrix4().makeRotationX(Math.PI / 2))
}

/** What tells how an agent is: a band of light around its head, wide in front like a visor. */
function band(): BufferGeometry {
  const [rx, ry, rz] = AGENT.head
  const columns = 28
  const points: number[] = []
  const faces: number[] = []
  const rows: [out: number, up: number][] = [
    [0.99, -1],
    [1.05, -0.75],
    [1.05, 0.75],
    [0.99, 1],
  ]
  rows.forEach(([out, up], j) => {
    for (let i = 0; i < columns; i++) {
      const turn = (i / columns) * 2 * Math.PI
      const half = 0.017 + 0.021 * smooth(-0.35, 0.75, Math.cos(turn))
      const y = 0.018 + up * half
      const r = Math.sqrt(1 - (y / ry) ** 2) * out
      points.push(Math.sin(turn) * rx * r, y, Math.cos(turn) * rz * r)
      if (j === rows.length - 1) continue
      const [a, b] = [j * columns + i, j * columns + ((i + 1) % columns)]
      faces.push(a, b, a + columns, b, b + columns, a + columns)
    }
  })
  return shape(points, faces)
}

function ring(radius: number, thickness: number): BufferGeometry {
  const torus = new TorusGeometry(radius, thickness, 8, 28)
  torus.deleteAttribute('uv')
  return torus.rotateX(Math.PI / 2)
}

function merged(parts: BufferGeometry[]): BufferGeometry {
  const geometry = mergeGeometries(parts)
  for (const part of parts) part.dispose()
  if (!geometry) throw new Error('Las piezas de una figura no encajan entre sí')
  return geometry
}

const PERSON = buildOf('regular')

/**
 * Every body a figure can be made of. Limbs are drawn at the size of a regular person and stretched
 * to each bone; the trunk starts at the hips, and heads and hair, in the middle of the head.
 */
export const SHAPES = {
  upperArm: () => limb(PERSON.upperArm, 0.05, 0.039),
  foreArm: () => limb(PERSON.foreArm, 0.039, 0.028),
  thigh: () => limb(PERSON.thigh, 0.076, 0.053),
  shin: () => limb(PERSON.shin, 0.052, 0.036, 0.004),
  hand: () =>
    loft(
      [
        [-0.012, 0.018, 0.018],
        [0.02, 0.026, 0.022],
        [0.07, 0.034, 0.019],
        [0.115, 0.029, 0.016],
        [0.15, 0.013, 0.01],
      ],
      8,
    ),
  shoe: () => shoe(PERSON.ankle),

  trunk: () =>
    loft(
      [
        [-0.045, 0.14, 0.104],
        [-0.03, 0.152, 0.113],
        [0.05, 0.15, 0.11],
        [0.15, 0.14, 0.102],
        [0.25, 0.151, 0.108, 0.003],
        [0.34, 0.168, 0.114, 0.004],
        [0.41, 0.176, 0.106, 0],
        [0.46, 0.158, 0.09, -0.004],
        [0.495, 0.104, 0.074, -0.006],
        [0.52, 0.062, 0.06, -0.002],
      ],
      18,
      2.35,
    ),
  hips: () =>
    loft(
      [
        [-0.115, 0.06, 0.07],
        [-0.09, 0.115, 0.1],
        [-0.04, 0.147, 0.11],
        [0.02, 0.146, 0.107],
      ],
      16,
      2.2,
    ),
  neck: () => limb(0.12, 0.047, 0.045).translate(0, 0.47, 0),
  collar: () =>
    loft(
      [
        [0.488, 0.078, 0.076, -0.002],
        [0.52, 0.066, 0.067, 0],
        [0.548, 0.059, 0.062, 0.002],
        [0.545, 0.048, 0.05, 0.002],
      ],
      14,
    ),
  shirtFront,
  head: () => headOf(PERSON.head, 0.24),
  buzz: () => hair(1.025, { front: 0.55, side: 0.05, back: -0.45 }),
  short: () => hair(1.1, SHORT),
  bob: () => hair(1.13, { front: 0.42, side: -0.95, back: -1.05 }),
  long: () => hair(1.11, { front: 0.45, side: -1.25, back: -2.3 }),
  bun: withBun,
  curly: () => hair(1.27, { front: 0.42, side: -0.45, back: -0.75 }, 0.06),
  glasses,

  chest: () =>
    loft(
      [
        [0.085, 0.03, 0.03],
        [0.1, 0.066, 0.055],
        [0.16, 0.095, 0.072],
        [0.24, 0.121, 0.084, 0.003],
        [0.3, 0.128, 0.082, 0.002],
        [0.35, 0.112, 0.069],
        [0.385, 0.068, 0.05],
        [0.4, 0.03, 0.03],
      ],
      18,
      2.3,
    ),
  waist: () =>
    loft(
      [
        [-0.085, 0.035, 0.04],
        [-0.065, 0.075, 0.066],
        [-0.02, 0.098, 0.078],
        [0.025, 0.09, 0.07],
        [0.05, 0.045, 0.04],
      ],
      16,
      2.2,
    ),
  egg: () => headOf(AGENT.head, 0.3),
  band,
  joint: () => {
    // Between two bones only a strip of it is seen, and there are eight in each agent.
    const ball = new SphereGeometry(1, 10, 6)
    ball.deleteAttribute('uv')
    return ball
  },
  ring: () => ring(0.082, 0.0125),

  /** Where the body touches the floor there is hardly any light, also when the sun does not arrive. */
  contact: () => {
    const points = [0, 0, 0]
    const faces: number[] = []
    const sides = 20
    for (let i = 0; i < sides; i++) {
      const turn = (i / sides) * 2 * Math.PI
      points.push(Math.sin(turn), 0, Math.cos(turn))
      faces.push(0, 1 + i, 1 + ((i + 1) % sides))
    }
    return shape(points, faces)
  },
} satisfies Record<string, () => BufferGeometry>

export type ShapeName = keyof typeof SHAPES
