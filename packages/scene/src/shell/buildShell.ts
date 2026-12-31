import type { Floor, FloorFinish } from '@office/contracts'
import { type BufferGeometry, ExtrudeGeometry, Path, Shape } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { Boxes } from '../geometry/boxes.ts'
import { outlineOf } from '../geometry/outline.ts'
import { arc, ribbon } from '../geometry/ribbon.ts'
import {
  CUT_HEIGHT,
  DOOR_THICKNESS,
  type DoorLeaf,
  doorLeaves,
  type WallPart,
  wallParts,
} from '../geometry/walls.ts'
import { type FloorPoint, toWorld } from '../geometry/world.ts'
import { dress, isPaint, type PaintName } from '../materials/paints.ts'

/** The building without furniture. Everything painted is one body, and what is of wood another. */
export interface ShellGeometry {
  floors: { finish: FloorFinish; geometry: BufferGeometry }[]
  /** Solid parts: they cast shadows and cover the sky. */
  solid: { material: 'paint' | 'oak'; geometry: BufferGeometry }[]
  glass: BufferGeometry | null
  /** The way each door swings, printed on the floor like in a plan. */
  swings: BufferGeometry | null
}

const FRAME = 0.036
/** Sheets of glass are not made longer than this: a joint every so often gives them their scale. */
const PANE_METERS = 1.25
const RAIL = 0.045

const WALL_MATERIAL = { plaster: 'plaster', brick: 'brick', wood: 'oak', glass: 'steel' } as const

class Parts {
  readonly #byName = new Map<PaintName | 'oak', Boxes>()

  of(name: PaintName | 'oak'): Boxes {
    const boxes = this.#byName.get(name) ?? new Boxes()
    this.#byName.set(name, boxes)
    return boxes
  }

  build(): ShellGeometry['solid'] {
    const byMaterial = new Map<'paint' | 'oak', BufferGeometry[]>()
    for (const [name, boxes] of this.#byName) {
      if (boxes.isEmpty) continue
      const material = isPaint(name) ? 'paint' : name
      const parts = byMaterial.get(material) ?? []
      byMaterial.set(material, [...parts, dress(boxes.build(), name)])
    }
    return [...byMaterial].map(([material, parts]) => ({
      material,
      geometry: mergeGeometries(parts),
    }))
  }
}

export function buildShell(floor: Floor, toCamera: FloorPoint): ShellGeometry {
  const parts = new Parts()
  const glass = new Boxes()
  for (const part of wallParts(floor, toCamera)) addWall(part, parts, glass)
  const leaves = doorLeaves(floor, toCamera)
  const glassWalls = new Set(
    floor.walls
      .filter((wall) => wall.material === 'glass')
      .flatMap((wall) => wall.openings.map((opening) => opening.id)),
  )
  for (const leaf of leaves) addDoor(leaf, glassWalls.has(leaf.openingId), parts, glass)

  const swings = leaves
    .filter((leaf) => !leaf.sliding)
    .map((leaf) => arc(leaf.hinge, leaf.open, leaf.closed))
  return {
    floors: floorsOf(floor),
    solid: parts.build(),
    glass: glass.isEmpty ? null : glass.build(),
    swings: swings.length > 0 ? ribbon(swings, 0.018, { y: 0.004 }) : null,
  }
}

function floorsOf(floor: Floor): ShellGeometry['floors'] {
  const byFinish = new Map<FloorFinish, Boxes>()
  for (const room of floor.rooms) {
    const boxes = byFinish.get(room.floor) ?? new Boxes()
    byFinish.set(room.floor, boxes)
    for (const { x, z, w, d } of room.rects) {
      boxes.floor(toWorld(x), toWorld(z), toWorld(w), toWorld(d))
    }
  }
  return [...byFinish].map(([finish, boxes]) => ({ finish, geometry: boxes.build() }))
}

type Triple = [number, number, number]

/** Places things along a wall without asking every time which way it runs. */
const along =
  ({ alongX, x, z }: Pick<WallPart, 'alongX' | 'x' | 'z'>) =>
  (offset: number, y: number, [length, height, thick]: Triple): [Triple, Triple] =>
    alongX
      ? [
          [x + offset, y, z],
          [length, height, thick],
        ]
      : [
          [x, y, z + offset],
          [thick, height, length],
        ]

function addWall(part: WallPart, parts: Parts, glass: Boxes) {
  const { bottom, top, length, thickness, kind, side } = part
  const at = along(part)
  const height = top - bottom
  const middle = (bottom + top) / 2

  if (kind === 'pane' || (part.material === 'glass' && kind === 'wall')) {
    const sheet = kind === 'pane' ? 0.024 : Math.min(thickness, 0.03)
    const steel = parts.of('steel')
    glass.add(...at(0, middle, [length, height, sheet]), { skip: ['bottom', 'top'] })
    parts.of('glassEdge').add(...at(0, top - 0.006, [length, 0.012, sheet]), { skip: ['bottom'] })
    steel.add(...at(0, bottom + RAIL / 2, [length, RAIL, thickness * (kind === 'pane' ? 0.5 : 1)]))
    // Posts at both ends of a window; in a glass wall, just the joints between sheets.
    const sheets = Math.max(1, Math.ceil(length / PANE_METERS))
    for (let i = 0; i <= sheets; i++) {
      const isEnd = i === 0 || i === sheets
      if (isEnd && kind !== 'pane') continue
      const inset = i === 0 ? FRAME / 2 : i === sheets ? -FRAME / 2 : 0
      const wide = kind === 'pane' ? FRAME : 0.02
      steel.add(...at((i / sheets - 0.5) * length + inset, middle, [wide, height, thickness * 0.5]))
    }
    return
  }

  // A window behind the glass wall's cut has no body: only its rail is left.
  const body = parts.of(WALL_MATERIAL[part.material])
  const isCut = top === CUT_HEIGHT[side]
  body.add(...at(0, middle, [length, height, thickness]), {
    skip: isCut ? ['bottom', 'top'] : ['bottom'],
  })
  if (!isCut) return
  parts.of('cut').add(...at(0, top - 0.001, [length, 0.002, thickness]), { skip: ['bottom'] })
  // Cut below the glass, a window is what it is in a plan: a clear band along the wall.
  if (kind === 'sill') {
    parts.of('plaster').add(...at(0, top, [length, 0.006, thickness * 0.4]), { skip: ['bottom'] })
  }
}

function addDoor(leaf: DoorLeaf, isGlass: boolean, parts: Parts, glass: Boxes) {
  const { hinge, open, width, side } = leaf
  const height = CUT_HEIGHT[side] - 0.012
  const angle = Math.atan2(-(open.z - hinge.z), open.x - hinge.x)
  const turn = { x: hinge.x, z: hinge.z, angle }
  const center = (offset: number, y: number): Triple => [hinge.x + offset, y, hinge.z]

  if (isGlass) {
    glass.add(center(width / 2, height / 2), [width, height, 0.02], { turn })
    parts.of('glassEdge').add(center(width / 2, height), [width, 0.012, 0.02], { turn })
  } else {
    parts.of('oak').add(center(width / 2, height / 2), [width, height, DOOR_THICKNESS], { turn })
  }
  if (height > 0.98) {
    parts
      .of('metal')
      .add(center(width - 0.09, 0.95), [0.12, 0.022, DOOR_THICKNESS + 0.09], { turn })
  }
}

/** The board the building stands on, with the outline of all its rooms. */
export function buildSlab(floor: Floor, thickness: number, ledge: number): BufferGeometry | null {
  const loops = outlineOf(
    floor.rooms.flatMap((room) => room.rects),
    ledge,
  )
  if (loops.length === 0) return null
  const area = (loop: FloorPoint[]) =>
    loop.reduce((sum, p, i) => {
      const q = loop[(i + 1) % loop.length] ?? p
      return sum + p.x * q.z - q.x * p.z
    }, 0) / 2
  const draw = <P extends Path>(path: P, loop: FloorPoint[]): P => {
    loop.forEach(({ x, z }, i) => void (i === 0 ? path.moveTo(x, -z) : path.lineTo(x, -z)))
    path.closePath()
    return path
  }
  // The outline walks buildings one way round and courtyards the other.
  const outer = loops.filter((loop) => area(loop) > 0).map((loop) => draw(new Shape(), loop))
  const holes = loops.filter((loop) => area(loop) < 0).map((loop) => draw(new Path(), loop))
  const [first] = outer
  if (first && outer.length === 1) first.holes = holes
  const geometry = new ExtrudeGeometry(outer, { depth: thickness, bevelEnabled: false })
  geometry.rotateX(-Math.PI / 2)
  geometry.translate(0, -thickness, 0)
  return dress(geometry, 'maple')
}
