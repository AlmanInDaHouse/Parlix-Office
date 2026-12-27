import { BufferAttribute, BufferGeometry } from 'three'

type Triple = readonly [number, number, number]
type Axis = 0 | 1 | 2
/** Turns what has just been added around a vertical axis: a door on its hinge, a chair at a table. */
export interface Turn {
  x: number
  z: number
  angle: number
}
export type Side = 'left' | 'right' | 'bottom' | 'top' | 'back' | 'front'

/** Each side of a box: which axis it looks along, in which sense, and the two axes it spans. */
const SIDES: readonly { side: Side; axis: Axis; sense: 1 | -1 }[] = [
  { side: 'left', axis: 0, sense: -1 },
  { side: 'right', axis: 0, sense: 1 },
  { side: 'bottom', axis: 1, sense: -1 },
  { side: 'top', axis: 1, sense: 1 },
  { side: 'back', axis: 2, sense: -1 },
  { side: 'front', axis: 2, sense: 1 },
]

/**
 * Gathers many boxes in one geometry. Texture coordinates are in metres and run along the longest
 * side, so wood has its real size and its grain goes the way a carpenter would cut it.
 */
export class Boxes {
  #positions: number[] = []
  #normals: number[] = []
  #uvs: number[] = []
  #indices: number[] = []
  #count = 0

  /** A box by its centre and its measures. `skip` leaves out the sides that nobody will see. */
  add(
    center: Triple,
    size: Triple,
    { skip = [], turn }: { skip?: readonly Side[]; turn?: Turn } = {},
  ): this {
    const first = this.#positions.length
    const long = size.indexOf(Math.max(...size)) as Axis
    // Two boards cut from the same tree are never the same piece of it.
    const shift = this.#count++ * 0.377
    for (const { side, axis, sense } of SIDES) {
      if (skip.includes(side)) continue
      const spans = ([0, 1, 2] as const).filter((other) => other !== axis)
      const [along = 0, across = 1] = spans[0] === long ? spans : [...spans].reverse()
      this.#face(center, size, { axis, sense, along: along as Axis, across: across as Axis }, shift)
    }
    if (turn) this.#turn(first, turn)
    return this
  }

  #turn(first: number, { x, z, angle }: Turn) {
    const [sin, cos] = [Math.sin(angle), Math.cos(angle)]
    for (const [values, px, pz] of [
      [this.#positions, x, z],
      [this.#normals, 0, 0],
    ] as const) {
      for (let i = first; i < values.length; i += 3) {
        const [dx, dz] = [(values[i] ?? 0) - px, (values[i + 2] ?? 0) - pz]
        values[i] = px + dx * cos + dz * sin
        values[i + 2] = pz - dx * sin + dz * cos
      }
    }
  }

  #face(
    center: Triple,
    size: Triple,
    { axis, sense, along, across }: { axis: Axis; sense: 1 | -1; along: Axis; across: Axis },
    shift: number,
  ) {
    const first = this.#positions.length / 3
    for (const [u, v] of [
      [-0.5, -0.5],
      [0.5, -0.5],
      [0.5, 0.5],
      [-0.5, 0.5],
    ] as const) {
      const point: [number, number, number] = [...center]
      point[axis] += (sense * size[axis]) / 2
      point[along] += u * size[along]
      point[across] += v * size[across]
      this.#positions.push(...point)
      const normal: [number, number, number] = [0, 0, 0]
      normal[axis] = sense
      this.#normals.push(...normal)
      this.#uvs.push((u + 0.5) * size[along] + shift, (v + 0.5) * size[across] + shift * 0.61)
    }
    // The product of the two axes looks along the third or against it: triangles have to look out.
    const outwards = ((along + 1) % 3 === across ? 1 : -1) === sense
    const order = outwards ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]
    this.#indices.push(...order.map((corner) => first + corner))
  }

  /** A flat rectangle that looks up. */
  floor(x: number, z: number, w: number, d: number, y = 0): this {
    const first = this.#positions.length / 3
    for (const [u, v] of [
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 0],
    ] as const) {
      this.#positions.push(x + u * w, y, z + v * d)
      this.#normals.push(0, 1, 0)
      // From the corner of the plan, so that the boards of two parts of a room meet.
      this.#uvs.push(x + u * w, z + v * d)
    }
    this.#indices.push(first, first + 1, first + 2, first, first + 2, first + 3)
    return this
  }

  get isEmpty() {
    return this.#indices.length === 0
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(this.#positions), 3))
    geometry.setAttribute('normal', new BufferAttribute(new Float32Array(this.#normals), 3))
    geometry.setAttribute('uv', new BufferAttribute(new Float32Array(this.#uvs), 2))
    geometry.setIndex(this.#indices)
    return geometry
  }
}
