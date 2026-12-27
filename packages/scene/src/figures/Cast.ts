import {
  type BufferGeometry,
  Color,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
  Quaternion,
  Vector3,
} from 'three'
import { buildOf } from './body.ts'
import type { AgentLook, PersonLook } from './looks.ts'
import type { FigureMaterials, Role } from './materials.ts'
import type { Pose } from './poses.ts'
import { SHAPES, type ShapeName } from './shapes.ts'
import { emptyJoints, jointsOf } from './skeleton.ts'

const ROLES: Record<ShapeName, Role> = {
  upperArm: 'cloth',
  foreArm: 'cloth',
  thigh: 'cloth',
  shin: 'cloth',
  hand: 'skin',
  shoe: 'cloth',
  trunk: 'cloth',
  hips: 'cloth',
  neck: 'skin',
  collar: 'cloth',
  shirtFront: 'cloth',
  head: 'skin',
  buzz: 'cloth',
  short: 'cloth',
  bob: 'cloth',
  long: 'cloth',
  bun: 'cloth',
  curly: 'cloth',
  glasses: 'cloth',
  chest: 'shell',
  waist: 'shell',
  egg: 'shell',
  band: 'glow',
  joint: 'metal',
  ring: 'metal',
  contact: 'contact',
}

const PERSON = buildOf('regular')
const UP = new Vector3(0, 1, 0)
const SIDEWAYS = new Vector3(1, 0, 0)
const BLACK = new Color(0, 0, 0)
const local = new Matrix4()
const keep = new Matrix4()
const tint = new Color()
const direction = new Vector3()
const turn = new Quaternion()
const size = new Vector3()
const joints = emptyJoints()

/** One mesh for each kind of body, with as many copies as figures need. */
interface Part {
  mesh: InstancedMesh
  count: number
  /** Colours hardly ever change: they only travel to the graphics card when they do. */
  isRepainted: boolean
}

function hasColor({ instanceColor }: InstancedMesh, index: number, { r, g, b }: Color) {
  if (!instanceColor) return false
  const { array } = instanceColor
  const at = 3 * index
  return (
    array[at] === Math.fround(r) &&
    array[at + 1] === Math.fround(g) &&
    array[at + 2] === Math.fround(b)
  )
}

/**
 * Draws all the figures of a scene. Every frame in which somebody moves they are placed again from
 * their poses; each shape is a single call to the graphics card however many there are.
 */
export class Cast {
  readonly group = new Group()
  readonly #parts = new Map<ShapeName, Part>()
  readonly #materials: FigureMaterials

  constructor(materials: FigureMaterials) {
    this.#materials = materials
  }

  begin() {
    for (const part of this.#parts.values()) part.count = 0
  }

  end() {
    for (const part of this.#parts.values()) {
      const { mesh, count, isRepainted } = part
      mesh.count = count
      mesh.visible = count > 0
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor && isRepainted) mesh.instanceColor.needsUpdate = true
      part.isRepainted = false
    }
  }

  dispose() {
    for (const { mesh } of this.#parts.values()) {
      mesh.geometry.dispose()
      mesh.dispose()
    }
    this.#parts.clear()
    this.group.clear()
  }

  #put(shape: ShapeName, base: Matrix4, color: Color) {
    const part = this.#room(shape)
    local.premultiply(base)
    part.mesh.setMatrixAt(part.count, local)
    if (!hasColor(part.mesh, part.count, color)) {
      part.mesh.setColorAt(part.count, color)
      part.isRepainted = true
    }
    part.count++
  }

  /** The mesh of a shape, with space for one more. */
  #room(shape: ShapeName): Part {
    const known = this.#parts.get(shape)
    const capacity = known?.mesh.instanceMatrix.count ?? 0
    if (known && known.count < capacity) return known
    const role = ROLES[shape]
    const geometry: BufferGeometry = known?.mesh.geometry ?? SHAPES[shape]()
    const mesh = new InstancedMesh(geometry, this.#materials[role], Math.max(16, capacity * 2))
    mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    mesh.frustumCulled = false
    mesh.castShadow = role !== 'glow' && role !== 'contact'
    mesh.receiveShadow = role !== 'glow' && role !== 'contact'
    mesh.renderOrder = role === 'contact' ? 1 : 0
    const part: Part = { mesh, count: known?.count ?? 0, isRepainted: true }
    if (known) {
      for (let i = 0; i < known.count; i++) {
        known.mesh.getMatrixAt(i, keep)
        mesh.setMatrixAt(i, keep)
        known.mesh.getColorAt(i, tint)
        mesh.setColorAt(i, tint)
      }
      this.group.remove(known.mesh)
      known.mesh.dispose()
    }
    this.#parts.set(shape, part)
    this.group.add(mesh)
    return part
  }

  draw(look: PersonLook | AgentLook, pose: Pose, base: Matrix4, shade: number) {
    const { build } = look
    jointsOf(build, pose, joints)
    if (shade > 0) {
      const r = build.shoulder * 1.75
      local.makeScale(r * shade, 1, r * 0.82 * shade).setPosition(0, 0.012, 0)
      this.#put('contact', base, BLACK)
    }
    if (look.kind === 'person') this.#person(look, base)
    else this.#agent(look, base)
  }

  #person(look: PersonLook, base: Matrix4) {
    const { build, skin, hair, top, sleeve, collar, shirtFront, bottom, shoes, glasses } = look
    const { girth } = build
    for (const side of [0, 1] as const) {
      const { shoulders, elbows, wrists, hips, knees, ankles } = joints
      this.#bone('upperArm', shoulders[side], elbows[side], PERSON.upperArm, girth, base, top)
      this.#bone('foreArm', elbows[side], wrists[side], PERSON.foreArm, girth, base, sleeve)
      this.#hand(elbows[side], wrists[side], 1, base, skin)
      this.#bone('thigh', hips[side], knees[side], PERSON.thigh, girth, base, bottom)
      this.#bone('shin', knees[side], ankles[side], PERSON.shin, girth, base, bottom)
      this.#foot(side, 1, base, shoes)
    }
    const wide = build.shoulder / PERSON.shoulder
    const onTrunk = (shape: ShapeName, color: Color, x = 1, z = 1) => {
      local.makeScale(x, 1, z).premultiply(joints.trunk)
      this.#put(shape, base, color)
    }
    onTrunk('trunk', top, wide, Math.sqrt(girth))
    onTrunk('hips', bottom, wide, Math.sqrt(girth))
    onTrunk('neck', skin)
    if (collar) onTrunk('collar', collar)
    if (shirtFront) onTrunk('shirtFront', shirtFront, 1, Math.sqrt(girth))
    local.copy(joints.skull)
    this.#put('head', base, skin)
    if (hair) {
      local.copy(joints.skull)
      this.#put(hair.shape, base, hair.color)
    }
    if (glasses) {
      local.copy(joints.skull)
      this.#put('glasses', base, glasses)
    }
  }

  #agent(look: AgentLook, base: Matrix4) {
    const { build, shell, limbs, joints: metal, light, ring } = look
    const { girth } = build
    const { shoulders, elbows, wrists, hips, knees, ankles, trunk, skull } = joints
    for (const side of [0, 1] as const) {
      // The bones stop before each joint: between both, the ball that lets it turn is seen.
      this.#bone('upperArm', shoulders[side], elbows[side], PERSON.upperArm, girth, base, limbs)
      this.#bone('foreArm', elbows[side], wrists[side], PERSON.foreArm, girth, base, limbs)
      this.#hand(elbows[side], wrists[side], 0.78, base, shell)
      this.#bone('thigh', hips[side], knees[side], PERSON.thigh, girth, base, limbs)
      this.#bone('shin', knees[side], ankles[side], PERSON.shin, girth, base, limbs)
      this.#foot(side, 0.64, base, shell)
      this.#ball(shoulders[side], 0.043, base, metal)
      this.#ball(elbows[side], 0.029, base, metal)
      this.#ball(knees[side], 0.038, base, metal)
    }
    const at = (shape: ShapeName, frame: Matrix4, y: number, scale: number, color: Color) => {
      local.makeScale(scale, scale, scale).setPosition(0, y, 0).premultiply(frame)
      this.#put(shape, base, color)
    }
    at('chest', trunk, 0, 1, shell)
    at('waist', trunk, 0, 1, shell)
    at('joint', trunk, 0.07, 0.046, metal)
    at('joint', trunk, build.spine + 0.055, 0.04, metal)
    at('egg', skull, 0, 1, shell)
    if (light) at('band', skull, 0, 1, light)
    if (ring) {
      at('ring', trunk, 0.392, 1, ring)
      at('ring', skull, build.head[1] * 0.78, 0.88, ring)
    }
  }

  #bone(
    shape: ShapeName,
    from: Vector3,
    to: Vector3,
    length: number,
    girth: number,
    base: Matrix4,
    color: Color,
  ) {
    direction.subVectors(to, from)
    const long = direction.length() || 1e-6
    turn.setFromUnitVectors(UP, direction.divideScalar(long))
    local.compose(from, turn, size.set(girth, long / length, girth))
    this.#put(shape, base, color)
  }

  /** It goes on in the direction of the forearm. */
  #hand(elbow: Vector3, wrist: Vector3, scale: number, base: Matrix4, color: Color) {
    direction.subVectors(wrist, elbow).normalize()
    turn.setFromUnitVectors(UP, direction)
    local.compose(wrist, turn, size.setScalar(scale))
    this.#put('hand', base, color)
  }

  #foot(side: 0 | 1, scale: number, base: Matrix4, color: Color) {
    turn.setFromAxisAngle(SIDEWAYS, -joints.tips[side])
    local.compose(joints.ankles[side], turn, size.setScalar(scale))
    this.#put('shoe', base, color)
  }

  #ball(at: Vector3, radius: number, base: Matrix4, color: Color) {
    local.makeScale(radius, radius, radius).setPosition(at)
    this.#put('joint', base, color)
  }
}
