import { BufferGeometry, Float32BufferAttribute, ShapeUtils, Vector2, Vector3 } from 'three'

export type Triple = readonly [x: number, y: number, z: number]
/** A point of something that lies flat, seen from above. */
export type Flat = readonly [x: number, z: number]

/** Two faces that meet at less than this look like one that bends. */
const SMOOTH = Math.cos((40 * Math.PI) / 180)
const TURN = 2 * Math.PI
/** In metres. Less than half a pixel, from as near as one can get. */
const UNSEEN = 0.002

/**
 * How many sides something round has: as many as it takes not to notice them, and no more, because each
 * triangle costs the same however small it is. In fours, so that it measures the same on all sides.
 */
export function sidesOf(radius: number): number {
  const half = Math.acos(1 - UNSEEN / Math.max(radius, UNSEEN))
  return Math.max(8, 4 * Math.ceil(Math.PI / half / 4))
}

/** Gathers corners and triangles. Each corner knows which way it looks and where it is on its cloth. */
class Skin {
  readonly #positions: number[] = []
  readonly #normals: number[] = []
  readonly #uvs: number[] = []
  readonly #indices: number[] = []

  corner(at: Triple, normal: Triple, uv: readonly [number, number]): number {
    this.#positions.push(...at)
    this.#normals.push(...normal)
    this.#uvs.push(...uv)
    return this.#positions.length / 3 - 1
  }

  triangle(a = 0, b = 0, c = 0) {
    this.#indices.push(a, b, c)
  }

  /** Between two rows of corners. It looks to the side from which the first one goes to the right. */
  strip(low: readonly number[], high: readonly number[]) {
    for (let i = 0; i < low.length - 1; i++) {
      this.triangle(low[i], low[i + 1], high[i + 1])
      this.triangle(low[i], high[i + 1], high[i])
    }
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(this.#positions, 3))
    geometry.setAttribute('normal', new Float32BufferAttribute(this.#normals, 3))
    geometry.setAttribute('uv', new Float32BufferAttribute(this.#uvs, 2))
    geometry.setIndex(this.#indices)
    return geometry
  }
}

/** Cuts the corners of a path with a curve that starts and ends at some distance from each of them. */
function bent(
  points: readonly (readonly number[])[],
  radiusOf: (index: number) => number,
  { steps, isClosed }: { steps: number; isClosed: boolean },
): number[][] {
  const count = points.length
  const path = points.flatMap((point, i) => {
    const [before, after] = [points[(i + count - 1) % count], points[(i + 1) % count]]
    const isEnd = !isClosed && (i === 0 || i === count - 1)
    const radius = radiusOf(i)
    if (isEnd || radius <= 0 || !before || !after) return [[...point]]
    const towards = (other: readonly number[]) => {
      const long = Math.hypot(...point.map((value, k) => (other[k] ?? 0) - value))
      const share = Math.min(0.5, radius / long)
      return point.map((value, k) => value + ((other[k] ?? 0) - value) * share)
    }
    const [from, to] = [towards(before), towards(after)]
    return Array.from({ length: steps + 1 }, (_, step) => {
      const t = step / steps
      return point.map(
        (corner, k) =>
          (1 - t) ** 2 * (from[k] ?? 0) + 2 * t * (1 - t) * corner + t ** 2 * (to[k] ?? 0),
      )
    })
  })
  // Where a bend starts just where the one before ends, there is only one point.
  return path.filter((point, i) => {
    const before = i > 0 || isClosed ? path.at(i - 1) : undefined
    return !before || Math.hypot(...point.map((value, k) => value - (before[k] ?? 0))) > 1e-6
  })
}

/** The outline of a board: its corners and how much each one is rounded. */
export const outline = (
  corners: readonly (readonly [x: number, z: number, radius?: number])[],
  steps = 4,
): Flat[] =>
  bent(
    corners.map(([x, z]) => [x, z]),
    (i) => corners[i]?.[2] ?? 0,
    { steps, isClosed: true },
  ).map(([x = 0, z = 0]) => [x, z])

/** A rectangle with its four corners rounded. */
export const board = (w: number, d: number, radius: number, steps = 4): Flat[] =>
  outline(
    [
      [-w / 2, -d / 2, radius],
      [w / 2, -d / 2, radius],
      [w / 2, d / 2, radius],
      [-w / 2, d / 2, radius],
    ],
    steps,
  )

export const disc = (radius: number, sides = sidesOf(radius)): Flat[] =>
  Array.from({ length: sides }, (_, i) => [
    radius * Math.cos((i / sides) * TURN),
    radius * Math.sin((i / sides) * TURN),
  ])

/** Anything cut out of a sheet, lying flat between two heights. The grain goes along its long side. */
export function prism(shape: readonly Flat[], bottom: number, top: number): BufferGeometry {
  const contour = shape.map(([x, z]) => new Vector2(x, z))
  if (ShapeUtils.isClockWise(contour)) contour.reverse()
  const [xs, zs] = [contour.map(({ x }) => x), contour.map(({ y }) => y)]
  const isWide = Math.max(...xs) - Math.min(...xs) >= Math.max(...zs) - Math.min(...zs)
  const skin = new Skin()

  for (const [y, sense] of [
    [top, 1],
    [bottom, -1],
  ] as const) {
    const corners = contour.map(({ x, y: z }) =>
      skin.corner([x, y, z], [0, sense, 0], isWide ? [x, z] : [z, x]),
    )
    for (const [a = 0, b = 0, c = 0] of ShapeUtils.triangulateShape(contour, [])) {
      const [p, q, r] = [contour[a], contour[b], contour[c]]
      if (!p || !q || !r) continue
      const looksUp = (q.y - p.y) * (r.x - p.x) - (q.x - p.x) * (r.y - p.y) > 0
      if (looksUp === sense > 0) skin.triangle(corners[a], corners[b], corners[c])
      else skin.triangle(corners[a], corners[c], corners[b])
    }
  }

  const edges = contour.map((p, i) => {
    const q = contour[(i + 1) % contour.length] ?? p
    const long = p.distanceTo(q) || 1
    return { p, q, long, normal: new Vector2((q.y - p.y) / long, (p.x - q.x) / long) }
  })
  let along = 0
  edges.forEach(({ p, q, long, normal }, i) => {
    const start = between(normal, edges.at(i - 1)?.normal)
    const end = between(normal, edges[(i + 1) % edges.length]?.normal)
    const row = (y: number) => [
      skin.corner([q.x, y, q.y], [end.x, 0, end.y], [along + long, y]),
      skin.corner([p.x, y, p.y], [start.x, 0, start.y], [along, y]),
    ]
    skin.strip(row(bottom), row(top))
    along += long
  })
  return skin.build()
}

/** Which way a corner looks: to the middle of the two faces that meet there, or only as its own. */
const between = (own: Vector2, beside: Vector2 | undefined) =>
  beside && beside.dot(own) > SMOOTH ? beside.clone().add(own).normalize() : own

const SIGNS = [-1, 1] as const

/**
 * A box with its edges rounded. Every corner looks where a round one would, so with a single step the
 * light goes round it as if it were: only its outline says that it is not.
 */
export function softBox([w, h, d]: Triple, radius: number, steps = 1): BufferGeometry {
  const skin = new Skin()
  const round = Math.min(radius, w / 2, h / 2, d / 2)
  const inner = [w / 2 - round, h / 2 - round, d / 2 - round] as const
  const share = (i: number) => Math.sin((i / steps) * (Math.PI / 2))
  /** Of each of the eight corners, the part of a ball: `i`, `j` and `k` add up to `steps`. */
  const corners = SIGNS.flatMap((x) =>
    SIGNS.flatMap((y) =>
      SIGNS.map((z) => {
        const signs = [x, y, z] as const
        const known = new Map<number, number>()
        const at = (i: number, j: number) => {
          const key = i * (steps + 1) + j
          const old = known.get(key)
          if (old !== undefined) return old
          const out = new Vector3(share(i), share(j), share(steps - i - j)).normalize()
          const look: Triple = [out.x * x, out.y * y, out.z * z]
          const point = signs.map(
            (sign, axis) => sign * (inner[axis] ?? 0) + (look[axis] ?? 0) * round,
          ) as [number, number, number]
          const [px, py, pz] = point
          const isUp = out.y >= out.x && out.y >= out.z
          const made = skin.corner(
            point,
            look,
            isUp ? [px, pz] : out.x > out.z ? [pz, py] : [px, py],
          )
          known.set(key, made)
          return made
        }
        return { x, y, z, at }
      }),
    ),
  )
  const corner = (x: number, y: number, z: number) =>
    corners[(x > 0 ? 4 : 0) + (y > 0 ? 2 : 0) + (z > 0 ? 1 : 0)]?.at ?? (() => 0)
  /** Turned round when it is seen in a mirror: triangles have to look out. */
  const triangle = (isMirror: boolean, a: number, b: number, c: number) =>
    isMirror ? skin.triangle(a, c, b) : skin.triangle(a, b, c)
  const quad = (isMirror: boolean, a: number, b: number, c: number, e: number) => {
    triangle(isMirror, a, b, c)
    triangle(isMirror, a, c, e)
  }

  for (const s of SIGNS) {
    // Faces: where only one of the three counts.
    quad(
      s < 0,
      corner(s, -1, 1)(steps, 0),
      corner(s, -1, -1)(steps, 0),
      corner(s, 1, -1)(steps, 0),
      corner(s, 1, 1)(steps, 0),
    )
    quad(
      s < 0,
      corner(-1, s, 1)(0, steps),
      corner(1, s, 1)(0, steps),
      corner(1, s, -1)(0, steps),
      corner(-1, s, -1)(0, steps),
    )
    quad(
      s < 0,
      corner(-1, -1, s)(0, 0),
      corner(1, -1, s)(0, 0),
      corner(1, 1, s)(0, 0),
      corner(-1, 1, s)(0, 0),
    )
    for (const t of SIGNS) {
      const isMirror = s * t < 0
      for (let i = 0; i < steps; i++) {
        // Edges along z, along x and along y.
        const j = steps - i
        quad(
          isMirror,
          corner(s, t, 1)(j, i),
          corner(s, t, -1)(j, i),
          corner(s, t, -1)(j - 1, i + 1),
          corner(s, t, 1)(j - 1, i + 1),
        )
        quad(
          isMirror,
          corner(1, s, t)(0, j),
          corner(-1, s, t)(0, j),
          corner(-1, s, t)(0, j - 1),
          corner(1, s, t)(0, j - 1),
        )
        quad(
          isMirror,
          corner(s, 1, t)(i, 0),
          corner(s, -1, t)(i, 0),
          corner(s, -1, t)(i + 1, 0),
          corner(s, 1, t)(i + 1, 0),
        )
      }
    }
  }
  for (const { x, y, z, at } of corners) {
    for (let i = 0; i < steps; i++) {
      for (let j = 0; j < steps - i; j++) {
        triangle(x * y * z < 0, at(i, j), at(i + 1, j), at(i, j + 1))
        if (i + j < steps - 1) triangle(x * y * z < 0, at(i + 1, j), at(i + 1, j + 1), at(i, j + 1))
      }
    }
  }
  return skin.build()
}

/**
 * What comes out of a lathe. The profile goes up along the outside, starting at the axis when it has a
 * bottom, and it can come back down along the inside, like in a pot.
 */
export function lathe(
  profile: readonly (readonly [radius: number, y: number])[],
  sides = sidesOf(Math.max(...profile.map(([radius]) => radius))),
): BufferGeometry {
  const skin = new Skin()
  const segments = profile.slice(1).map(([r1, y1], i) => {
    const [r0, y0] = profile[i] ?? [r1, y1]
    const long = Math.hypot(r1 - r0, y1 - y0) || 1
    return { r0, y0, r1, y1, normal: new Vector2((y1 - y0) / long, (r0 - r1) / long) }
  })
  segments.forEach(({ r0, y0, r1, y1, normal }, i) => {
    const ring = (radius: number, y: number, look: Vector2) =>
      Array.from({ length: sides + 1 }, (_, side) => {
        const turn = (side / sides) * TURN
        const [sin, cos] = [Math.sin(turn), Math.cos(turn)]
        const isFlat = Math.abs(look.y) > 0.7
        return skin.corner(
          [radius * sin, y, radius * cos],
          [look.x * sin, look.y, look.x * cos],
          isFlat ? [radius * sin, radius * cos] : [turn * radius, y],
        )
      })
    skin.strip(
      ring(r0, y0, between(normal, segments[i - 1]?.normal)),
      ring(r1, y1, between(normal, segments[i + 1]?.normal)),
    )
  })
  return skin.build()
}

export interface PipeOptions {
  sides?: number
  /** How far from each corner the bend starts. */
  bend?: number
  /** The end meets the beginning, like in a ring. */
  isClosed?: boolean
}

/** A tube that follows a path: the frame of a chair, a cable, the arm of a lamp. */
export function pipe(
  path: readonly Triple[],
  radius: number | readonly [start: number, end: number],
  { sides = 8, bend = 0, isClosed = false }: PipeOptions = {},
): BufferGeometry {
  const points = bent(path, () => bend, { steps: 4, isClosed }).map(
    ([x, y, z]) => new Vector3(x, y, z),
  )
  const count = points.length
  const step = (i: number) => {
    const [p, q] = [points[(i + count) % count], points[(i + 1 + count) % count]]
    return p && q ? q.clone().sub(p).normalize() : new Vector3(0, 1, 0)
  }
  const [thin, thick] = typeof radius === 'number' ? [radius, radius] : radius
  const skin = new Skin()
  // Carried along the path: each ring starts from the same side as the one before, without a twist.
  const across = new Vector3(0, 1, 0)
  if (Math.abs(step(0).y) > 0.9) across.set(1, 0, 0)
  let along = 0
  const rings = points.map((point, i) => {
    const isFirst = !isClosed && i === 0
    const isLast = !isClosed && i === count - 1
    const forward = isFirst
      ? step(0)
      : isLast
        ? step(i - 1)
        : step(i - 1)
            .add(step(i))
            .normalize()
    across.addScaledVector(forward, -across.dot(forward)).normalize()
    const over = forward.clone().cross(across)
    const wide = thin + ((thick - thin) * i) / Math.max(1, count - 1)
    along += i > 0 ? point.distanceTo(points[i - 1] ?? point) : 0
    const around = Array.from({ length: sides + 1 }, (_, k) => {
      const turn = (k / sides) * TURN
      const out = across
        .clone()
        .multiplyScalar(Math.cos(turn))
        .addScaledVector(over, Math.sin(turn))
      return { out, at: point.clone().addScaledVector(out, wide), uv: turn * wide }
    })
    const distance = along
    return {
      forward,
      point,
      around,
      corners: around.map(({ out, at, uv }) =>
        skin.corner(at.toArray(), out.toArray(), [distance, uv]),
      ),
    }
  })
  rings.forEach(({ corners }, i) => {
    const next = rings[i + 1] ?? (isClosed ? rings[0] : undefined)
    if (next) skin.strip(corners, next.corners)
  })
  for (const [end, sense] of isClosed
    ? []
    : ([
        [rings[0], -1],
        [rings.at(-1), 1],
      ] as const)) {
    if (!end) continue
    const look = end.forward.clone().multiplyScalar(sense).toArray()
    const middle = skin.corner(end.point.toArray(), look, [0, 0])
    const rim = end.around.map(({ at }) => skin.corner(at.toArray(), look, [0, 0]))
    for (let k = 0; k < sides; k++) {
      if (sense > 0) skin.triangle(middle, rim[k], rim[k + 1])
      else skin.triangle(middle, rim[k + 1], rim[k])
    }
  }
  return skin.build()
}

export interface SheetOptions {
  /** Into how many parts it is divided along `u` and along `v`, or where, from 0 to 1. */
  across?: number | readonly number[]
  along?: number | readonly number[]
  /** With a rounded rim it needs more of them there than in the middle. */
  isRounded?: boolean
}

/**
 * Something thin that bends: the shell of a chair, a leaf, the cover of a cushion. `at` says where its
 * middle is, for `u` and `v` from 0 to 1, and `thick` how much there is of it on each point.
 */
export function sheet(
  at: (u: number, v: number) => Triple,
  thick: number | ((u: number, v: number) => number),
  { across = 6, along = 6, isRounded = false }: SheetOptions = {},
): BufferGeometry {
  const cuts = (parts: number | readonly number[]) =>
    typeof parts === 'number'
      ? Array.from({ length: parts + 1 }, (_, i) =>
          isRounded ? (1 - Math.cos((Math.PI * i) / parts)) / 2 : i / parts,
        )
      : parts
  const [columns, rows] = [cuts(across), cuts(along)]
  const thickness = typeof thick === 'number' ? () => thick : thick
  const pointAt = (u: number, v: number) => new Vector3(...at(u, v))
  const slope = (from: Vector3, to: Vector3) => to.sub(from)
  const grid = rows.map((v) =>
    columns.map((u) => {
      const [u0, u1] = [Math.max(0, u - 0.01), Math.min(1, u + 0.01)]
      const [v0, v1] = [Math.max(0, v - 0.01), Math.min(1, v + 0.01)]
      const right = slope(pointAt(u0, v), pointAt(u1, v))
      const up = slope(pointAt(u, v0), pointAt(u, v1))
      const out = right.cross(up).normalize()
      const half = thickness(u, v) / 2
      const middle = pointAt(u, v)
      return {
        front: middle.clone().addScaledVector(out, half),
        back: middle.addScaledVector(out, -half),
        isOpen: half > 1e-4,
      }
    }),
  )
  type Node = (typeof grid)[number][number]
  const skin = new Skin()
  // In metres over the cloth, measured along the middle.
  const middleRow = grid[grid.length >> 1] ?? []
  const middleColumn = grid.map((row) => row[row.length >> 1])
  const lengths = (nodes: readonly (Node | undefined)[]) => {
    let sum = 0
    return nodes.map((node, i) => {
      const before = nodes[i - 1]
      if (node && before) sum += node.front.distanceTo(before.front)
      return sum
    })
  }
  const [us, vs] = [lengths(middleRow), lengths(middleColumn)]
  const none: Triple = [0, 0, 0]
  const cover = (side: 'front' | 'back') =>
    grid.map((row, j) =>
      row.map((node, i) => skin.corner(node[side].toArray(), none, [us[i] ?? 0, vs[j] ?? 0])),
    )
  const [front, back] = [cover('front'), cover('back')]
  for (let j = 0; j < grid.length - 1; j++) {
    skin.strip(front[j] ?? [], front[j + 1] ?? [])
    skin.strip(back[j + 1] ?? [], back[j] ?? [])
  }
  const rims: Node[][] = [
    grid[0] ?? [],
    grid.map((row) => row.at(-1) as Node),
    [...(grid.at(-1) ?? [])].reverse(),
    grid.map((row) => row[0] as Node).reverse(),
  ]
  for (const rim of rims) {
    if (!rim.some(({ isOpen }) => isOpen)) continue
    const row = (side: 'front' | 'back') =>
      rim.map((node, i) => skin.corner(node[side].toArray(), none, [i * 0.05, 0]))
    skin.strip(row('back'), row('front'))
  }
  const geometry = skin.build()
  geometry.computeVertexNormals()
  // Where both sides meet in a point there is no triangle to say which way it looks.
  const normal = geometry.getAttribute('normal')
  for (let i = 0; i < normal.count; i++) {
    if (Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) < 0.5) normal.setXYZ(i, 0, 1, 0)
  }
  return geometry
}

export interface PadOptions {
  /** How much it comes out at each point of its face, for `x` and `y` from -1 to 1. */
  bow?: (x: number, y: number) => number
  /** How wide it is at each height, next to its widest. */
  taper?: (y: number) => number
  /** From 0, a rectangle, to 1, an oval: how much its corners are rounded. */
  roundness?: number
  /** The higher, the flatter it is in the middle and the more sudden its edge. */
  firmness?: number
  parts?: number
}

/**
 * Takes a square to the same with its corners rounded. What was a frame around the middle still is one:
 * `rim` says which, from 0 in the middle to 1 on the edge.
 */
export function rounded(a: number, b: number, roundness: number) {
  const rim = Math.max(Math.abs(a), Math.abs(b))
  const power = 2 / Math.max(0.05, roundness)
  const long = (Math.abs(a) ** power + Math.abs(b) ** power) ** (1 / power) || 1
  return { x: (a * rim) / long, y: (b * rim) / long, rim }
}

/** A cushion standing up, seen from the front: it swells in the middle and closes in a seam. */
export function pad(
  w: number,
  h: number,
  thick: number,
  { bow = () => 0, taper = () => 1, roundness = 0.3, firmness = 6, parts = 8 }: PadOptions = {},
): BufferGeometry {
  return sheet(
    (u, v) => {
      const { x, y } = rounded(2 * u - 1, 2 * v - 1, roundness)
      const wide = x * taper(y)
      return [(wide * w) / 2, (y * h) / 2, bow(wide, y)]
    },
    (u, v) => {
      const { rim } = rounded(2 * u - 1, 2 * v - 1, roundness)
      return thick * Math.sqrt(Math.max(0, 1 - rim ** firmness))
    },
    { across: parts, along: parts, isRounded: true },
  )
}

/** For what is not a body but a surface: a screen, that has only one side. */
export function surface(
  points: readonly Triple[],
  triangles: readonly number[],
  uvs: readonly (readonly [number, number])[],
): BufferGeometry {
  const skin = new Skin()
  for (const [i, point] of points.entries()) skin.corner(point, [0, 0, 1], uvs[i] ?? [0, 0])
  for (let i = 0; i < triangles.length; i += 3) {
    skin.triangle(triangles[i], triangles[i + 1], triangles[i + 2])
  }
  const geometry = skin.build()
  geometry.computeVertexNormals()
  return geometry
}
