import { type BufferGeometry, Color, Float32BufferAttribute, Uint8BufferAttribute } from 'three'

/** What shines by itself: a lamp that is on, a pilot light, the edge of a sheet of glass. */
export const GLOWS = ['lamp', 'pilot', 'edge'] as const
export type Glow = (typeof GLOWS)[number]

interface Paint {
  color: string
  roughness: number
  metalness?: number
  glow?: Glow
}

/**
 * Everything that is of one colour and has no picture on it. Each corner of a body carries its own
 * paint, so a cabinet, its handles and the dark gaps between its doors are drawn all at once.
 */
export const PAINTS = {
  plaster: { color: '#e9e7e1', roughness: 0.94 },
  brick: { color: '#b98a72', roughness: 0.96 },
  /** The section of a wall, as in a plan: what the saw has gone through is dark. */
  cut: { color: '#3c423f', roughness: 0.9 },
  /** Painted boards and plastics. White, for whoever gives it a colour. */
  lacquer: { color: '#ffffff', roughness: 0.48 },
  /** Paper, clay, felt: the same without any shine. */
  matte: { color: '#ffffff', roughness: 0.94 },
  leather: { color: '#ffffff', roughness: 0.56 },
  /** Turned wood, too thin for its grain to be seen. */
  timber: { color: '#b48a5c', roughness: 0.62 },
  leaf: { color: '#ffffff', roughness: 0.7 },
  dark: { color: '#26292b', roughness: 0.5 },
  stone: { color: '#5a5d5c', roughness: 0.34 },
  metal: { color: '#b9bcbd', roughness: 0.34, metalness: 0.92 },
  steel: { color: '#3a3e40', roughness: 0.42, metalness: 0.55 },
  brass: { color: '#b8965a', roughness: 0.36, metalness: 0.88 },
  /** Gives light at night: the head of a lamp. */
  lampshade: { color: '#efe7d8', roughness: 0.8, glow: 'lamp' },
  /** Pilot lights: always on, and at night they stand out. */
  light: { color: '#1d2a26', roughness: 0.4, glow: 'pilot' },
  /** The edge of a sheet of glass, where it looks green. */
  glassEdge: { color: '#9dc4b9', roughness: 0.2, glow: 'edge' },
} as const satisfies Record<string, Paint>
export type PaintName = keyof typeof PAINTS

export const isPaint = (name: string): name is PaintName => Object.hasOwn(PAINTS, name)

/** What is laid over a paint or a cloth. */
export interface Look {
  /** Multiplies the colour that it has. */
  color?: string
  /**
   * Takes the colour of the placed object instead, when it has one. A number under 1 takes it darker:
   * the border of a rug, the hills that are nearer in a picture.
   */
  tint?: boolean | number
}

const PLAIN: Paint = { color: '#ffffff', roughness: 1 }
const base = new Color()
const over = new Color()

/**
 * Writes on every corner what it is made of. The materials that read it multiply by this what they
 * have: for a wood or a cloth it only says whether it takes another colour.
 */
export function dress(
  geometry: BufferGeometry,
  name: string,
  { color = '#ffffff', tint = false }: Look = {},
): BufferGeometry {
  const { roughness, metalness = 0, glow, ...paint }: Paint = isPaint(name) ? PAINTS[name] : PLAIN
  const { count } = geometry.getAttribute('position')
  const own = geometry.getAttribute('color')
  const share = Number(tint)
  base.set(paint.color).multiply(over.set(color))
  const colors = new Float32Array(count * 3)
  const finishes = new Uint8Array(count * 4)
  const finish = [roughness, metalness, share].map((value) => Math.round(value * 255))
  for (let i = 0; i < count; i++) {
    // Whatever brings its own shades, like a leaf, keeps them.
    colors.set(
      own ? [base.r * own.getX(i), base.g * own.getY(i), base.b * own.getZ(i)] : base.toArray(),
      i * 3,
    )
    finishes.set([...finish, glow ? GLOWS.indexOf(glow) + 1 : 0], i * 4)
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geometry.setAttribute('finish', new Uint8BufferAttribute(finishes, 4, true))
  return geometry
}
