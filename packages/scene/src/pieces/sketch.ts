import {
  type BufferAttribute,
  type BufferGeometry,
  CylinderGeometry,
  Euler,
  Float32BufferAttribute,
  IcosahedronGeometry,
  Matrix4,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { PieceSpec } from '../catalog/index.ts'
import { Boxes } from '../geometry/boxes.ts'
import type { MaterialName } from '../materials/materials.ts'
import { dress, isPaint, type Look, type PaintName } from '../materials/paints.ts'
import type { Flat, PipeOptions, Triple } from './bodies.ts'
import * as bodies from './bodies.ts'

/** Cut from something with a grain, that would be seen repeated. */
const GRAINED: ReadonlySet<MaterialName> = new Set(['oak', 'walnut', 'maple', 'fabric'])
/** Neither takes another colour nor has parts of several. */
const PLAIN: ReadonlySet<MaterialName> = new Set(['screen', 'glass', 'water', 'perforated'])

/** The part of a piece that is drawn at once. Each of its corners knows its colour: see `paints.ts`. */
export interface Solid {
  material: MaterialName
  /** In metres, standing on y = 0, centred, and looking towards +z like everything in the plan. */
  geometry: BufferGeometry
}

export interface Drawing {
  solids: Solid[]
}

/** Draws a piece with the measures that its record says. */
export type Draw = (spec: PieceSpec) => Sketch

interface Place {
  /** Radians, in x, y, z. */
  turn?: Triple
}

/** Puts pieces together with a few simple bodies, grouped as they will be drawn. */
export class Sketch {
  readonly #groups = new Map<MaterialName, BufferGeometry[]>()
  #made: { name: PaintName | MaterialName; look: Look } = { name: 'lacquer', look: {} }
  #count = 0

  /** What is added from here on is made of this. */
  of(name: PaintName | Exclude<MaterialName, 'paint'>, look: Look = {}): this {
    this.#made = { name, look }
    return this
  }

  box(center: Triple, size: Triple, place?: Place): this {
    return this.shape(new Boxes().add([0, 0, 0], size).build(), center, place)
  }

  /** The same with its edges rounded, for what is soft to the touch. */
  cushion(center: Triple, size: Triple, radius: number, place?: Place): this {
    return this.shape(bodies.softBox(size, radius, radius > 0.03 ? 3 : 1), center, place)
  }

  /** A cylinder, or a cone cut at the top when it has two radii. */
  tube(center: Triple, radius: number | [number, number], height: number, place?: Place): this {
    const [bottom, top] = typeof radius === 'number' ? [radius, radius] : radius
    const widest = Math.max(bottom, top)
    const sides = widest > 0.08 ? 28 : widest > 0.02 ? 14 : 8
    return this.shape(inMeters(new CylinderGeometry(top, bottom, height, sides)), center, place)
  }

  ball(center: Triple, [rx, ry, rz]: Triple, place?: Place): this {
    // As round as a globe, the castors of the chairs were almost half of the triangles of the furniture.
    const [around, high] = Math.max(rx, ry, rz) < 0.05 ? [8, 6] : [18, 12]
    const geometry = new SphereGeometry(1, around, high)
    geometry.scale(rx, ry, rz)
    geometry.computeVertexNormals()
    return this.shape(inMeters(geometry), center, place)
  }

  /** Paper that somebody has made into a ball. */
  crumple(center: Triple, radius: number, turn: number): this {
    return this.shape(new IcosahedronGeometry(radius), center, { turn: [turn, 2 * turn, 0] })
  }

  /** Something cut out of a board. `top` is where its upper side is, and it goes down from there. */
  prism(shape: readonly Flat[], [x, top, z]: Triple, thick: number, place?: Place): this {
    return this.shape(bodies.prism(shape, -thick, 0), [x, top, z], place)
  }

  lathe(
    profile: readonly (readonly [radius: number, y: number])[],
    center?: Triple,
    { sides, ...place }: Place & { sides?: number } = {},
  ): this {
    return this.shape(bodies.lathe(profile, sides), center, place)
  }

  pipe(
    path: readonly Triple[],
    radius: number | readonly [start: number, end: number],
    options?: PipeOptions,
  ): this {
    return this.shape(bodies.pipe(path, radius, options))
  }

  shape(
    geometry: BufferGeometry,
    center: Triple = [0, 0, 0],
    { turn = [0, 0, 0] }: Place = {},
  ): this {
    geometry.applyMatrix4(
      new Matrix4().compose(
        new Vector3(...center),
        new Quaternion().setFromEuler(new Euler(...turn)),
        new Vector3(1, 1, 1),
      ),
    )
    if (!geometry.index) {
      const { count } = geometry.getAttribute('position')
      geometry.setIndex(Array.from({ length: count }, (_, i) => i))
    }
    const { name, look } = this.#made
    const material = isPaint(name) ? 'paint' : name
    if (!PLAIN.has(material)) dress(geometry, name, look)
    // Two boards, or two cushions, are never cut from the same spot of the cloth.
    if (GRAINED.has(material)) shift(geometry, this.#count++)
    this.#groups.set(material, [...(this.#groups.get(material) ?? []), geometry])
    return this
  }

  /** Stretches it until each side is where the measures say. For what grows as it wants: a plant. */
  fit(radius: number, height: number): this {
    const all = [...this.#groups.values()].flat()
    const sides: [axis: 0 | 1 | 2, sense: 1 | -1, reach: number][] = [
      [0, 1, radius],
      [0, -1, radius],
      [1, 1, height],
      [2, 1, radius],
      [2, -1, radius],
    ]
    for (const [axis, sense, reach] of sides) {
      const positions = all.map((geometry) => geometry.getAttribute('position'))
      let furthest = 0
      for (const position of positions) {
        for (let i = 0; i < position.count; i++) {
          furthest = Math.max(furthest, sense * position.getComponent(i, axis))
        }
      }
      for (const position of positions) {
        for (let i = 0; i < position.count; i++) {
          const value = position.getComponent(i, axis)
          if (sense * value > 0) position.setComponent(i, axis, (value * reach) / furthest)
        }
      }
    }
    return this
  }

  draw(): Drawing {
    return {
      solids: [...this.#groups].map(([material, parts]) => {
        const geometry = mergeGeometries(parts)
        for (const part of parts) part.dispose()
        cutFlush(geometry)
        return { material, geometry }
      }),
    }
  }
}

/** The end of a leg that leans goes a few millimetres into the floor: it is cut there. */
function cutFlush(geometry: BufferGeometry) {
  const position = geometry.getAttribute('position')
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i)
    if (y < 0 && y > -0.01) position.setY(i, 0)
  }
}

function shift(geometry: BufferGeometry, index: number) {
  const uv = geometry.getAttribute('uv') as BufferAttribute
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) + index * 0.377, uv.getY(i) + index * 0.23)
  }
}

/**
 * Texture coordinates in metres, laid from the side each face looks to. The ones that come with
 * Three's shapes go from 0 to 1 whatever their size, and would stretch the wood.
 */
function inMeters(geometry: BufferGeometry): BufferGeometry {
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  const uv = new Float32Array(position.count * 2)
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)]
    const [nx, ny, nz] = [normal.getX(i), normal.getY(i), normal.getZ(i)].map(Math.abs) as [
      number,
      number,
      number,
    ]
    const [u, v] = ny >= nx && ny >= nz ? [x, z] : nx >= nz ? [z, y] : [x, y]
    uv.set([u, v], i * 2)
  }
  return geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
}
