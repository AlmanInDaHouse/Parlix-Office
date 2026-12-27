import {
  type BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  Euler,
  Float32BufferAttribute,
  Matrix4,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { Boxes } from '../geometry/boxes.ts'
import type { MaterialName } from '../materials/materials.ts'

type Triple = readonly [number, number, number]

/** The part of a piece that is made of one material. */
export interface Solid {
  material: MaterialName
  /** In metres, standing on y = 0, centred, and looking towards +z like everything in the plan. */
  geometry: BufferGeometry
  /** Multiplies the colour of the material. */
  color: string
  /** Takes the colour of the placed object instead, when it has one. */
  tint: boolean
}

export interface Drawing {
  solids: Solid[]
}

interface Look {
  color?: string
  tint?: boolean
}

interface Place {
  /** Radians, in x, y, z. */
  turn?: Triple
}

/** Puts pieces together with a few simple bodies, grouped by material as they will be drawn. */
export class Sketch {
  readonly #groups = new Map<string, Omit<Solid, 'geometry'> & { parts: BufferGeometry[] }>()
  #group: { parts: BufferGeometry[] } = { parts: [] }

  /** What is added from here on is made of this. */
  of(material: MaterialName, { color = '#ffffff', tint = false }: Look = {}): this {
    const key = `${material}:${color}:${tint}`
    const group = this.#groups.get(key) ?? { material, color, tint, parts: [] }
    this.#groups.set(key, group)
    this.#group = group
    return this
  }

  box(center: Triple, size: Triple, place?: Place): this {
    return this.#add(new Boxes().add([0, 0, 0], size).build(), center, place)
  }

  /** The same with its edges rounded, for what is soft to the touch. */
  cushion(center: Triple, [w, h, d]: Triple, radius: number, place?: Place): this {
    return this.#add(inMeters(new RoundedBoxGeometry(w, h, d, 2, radius)), center, place)
  }

  /** A cylinder, or a cone cut at the top when it has two radii. */
  tube(center: Triple, radius: number | [number, number], height: number, place?: Place): this {
    const [bottom, top] = typeof radius === 'number' ? [radius, radius] : radius
    const sides = Math.max(bottom, top) > 0.08 ? 28 : 12
    return this.#add(inMeters(new CylinderGeometry(top, bottom, height, sides)), center, place)
  }

  ball(center: Triple, [rx, ry, rz]: Triple, place?: Place): this {
    // As round as a globe, the castors of the chairs were almost half of the triangles of the furniture.
    const [around, high] = Math.max(rx, ry, rz) < 0.05 ? [8, 6] : [18, 12]
    const geometry = new SphereGeometry(1, around, high)
    geometry.scale(rx, ry, rz)
    geometry.computeVertexNormals()
    return this.#add(inMeters(geometry), center, place)
  }

  shape(geometry: BufferGeometry, center: Triple = [0, 0, 0], place?: Place): this {
    return this.#add(geometry, center, place)
  }

  #add(geometry: BufferGeometry, center: Triple, { turn = [0, 0, 0] }: Place = {}): this {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry
    flat.applyMatrix4(
      new Matrix4().compose(
        new Vector3(...center),
        new Quaternion().setFromEuler(new Euler(...turn)),
        new Vector3(1, 1, 1),
      ),
    )
    this.#group.parts.push(flat)
    return this
  }

  draw(): Drawing {
    const solids: Solid[] = []
    for (const { parts, ...look } of this.#groups.values()) {
      const geometry = parts.length > 0 ? mergeGeometries(parts) : null
      for (const part of parts) part.dispose()
      if (geometry) solids.push({ ...look, geometry })
    }
    return { solids }
  }
}

/**
 * Texture coordinates in metres, laid from the side each face looks to. The ones that come with
 * Three's shapes go from 0 to 1 whatever their size, and would stretch the wood.
 */
function inMeters(geometry: BufferGeometry): BufferGeometry {
  const position = geometry.getAttribute('position') as BufferAttribute
  const normal = geometry.getAttribute('normal') as BufferAttribute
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
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  return geometry
}

/** For pieces whose shape is not a body but a surface, such as a leaf. */
export function surface(points: readonly Triple[], triangles: readonly number[]): BufferGeometry {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(points.flat(), 3))
  geometry.setAttribute(
    'uv',
    new Float32BufferAttribute(
      points.flatMap(([x, , z]) => [x, z]),
      2,
    ),
  )
  geometry.setIndex([...triangles])
  geometry.computeVertexNormals()
  return geometry
}
