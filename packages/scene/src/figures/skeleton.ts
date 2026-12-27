import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import type { Build } from './body.ts'
import { AT, type Pose } from './poses.ts'

type Pair = [Vector3, Vector3]

/** Where every joint of a figure is, on its own axes. */
export interface Joints {
  /** From the axes of the trunk (origin in the hips) and of the head to those of the figure. */
  trunk: Matrix4
  skull: Matrix4
  head: Vector3
  shoulders: Pair
  elbows: Pair
  wrists: Pair
  hips: Pair
  knees: Pair
  ankles: Pair
  /** How much each foot is tilted: up when positive. */
  tips: [number, number]
}

const pair = (): Pair => [new Vector3(), new Vector3()]

/** To be filled again and again: a crowd that walks does this thousands of times per second. */
export const emptyJoints = (): Joints => ({
  trunk: new Matrix4(),
  skull: new Matrix4(),
  head: new Vector3(),
  shoulders: pair(),
  elbows: pair(),
  wrists: pair(),
  hips: pair(),
  knees: pair(),
  ankles: pair(),
  tips: [0, 0],
})

const euler = new Euler()
const turn = new Quaternion()
const ONE = new Vector3(1, 1, 1)
const pole = new Vector3()
const knee = new Vector3()

export function jointsOf(build: Build, pose: Pose, joints: Joints = emptyJoints()): Joints {
  const read = (at: number) => pose[at] ?? 0
  const point = (at: number, into: Vector3) => into.set(read(at), read(at + 1), read(at + 2))
  const { trunk, skull, head } = joints

  turn.setFromEuler(euler.set(read(AT.lean), read(AT.twist), 0, 'YXZ'))
  trunk.compose(point(AT.hips, head), turn, ONE)
  head.set(0, build.spine + build.neck, 0.012).applyMatrix4(trunk)
  turn.setFromEuler(
    euler.set(read(AT.lean) * 0.35 + read(AT.nod), read(AT.twist) + read(AT.look), 0, 'YXZ'),
  )
  skull.compose(head, turn, ONE)

  for (const side of [0, 1] as const) {
    const sign = side === 0 ? 1 : -1
    joints.shoulders[side].set(sign * build.shoulder, build.spine - 0.03, 0).applyMatrix4(trunk)
    point(side === 0 ? AT.leftHand : AT.rightHand, joints.wrists[side])
    point(side === 0 ? AT.leftElbow : AT.rightElbow, pole)
    bend(
      joints.shoulders[side],
      joints.wrists[side],
      build.upperArm,
      build.foreArm,
      pole,
      joints.elbows[side],
    )

    joints.hips[side].set(sign * build.hip, -0.01, 0.01).applyMatrix4(trunk)
    point(side === 0 ? AT.leftFoot : AT.rightFoot, joints.ankles[side])
    joints.tips[side] = read(side === 0 ? AT.leftTip : AT.rightTip)
    // Knees go forward and a little outwards.
    bend(
      joints.hips[side],
      joints.ankles[side],
      build.thigh,
      build.shin,
      knee.set(sign * 0.12, 0.35, 1),
      joints.knees[side],
    )
  }
  return joints
}

const along = new Vector3()

/**
 * Two bones between two points: finds the joint in the middle, on the side of `pole`. If the end is
 * out of reach it is brought back, because a bone does not stretch.
 */
function bend(from: Vector3, to: Vector3, a: number, b: number, pole: Vector3, middle: Vector3) {
  along.subVectors(to, from)
  const wanted = along.length() || 1e-6
  const distance = Math.min(Math.max(wanted, Math.abs(a - b) + 1e-4), a + b - 1e-4)
  along.divideScalar(wanted)
  if (distance !== wanted) to.copy(from).addScaledVector(along, distance)
  const ahead = (a * a - b * b + distance * distance) / (2 * distance)
  const aside = Math.sqrt(Math.max(0, a * a - ahead * ahead))
  pole.addScaledVector(along, -pole.dot(along)).normalize()
  middle.copy(from).addScaledVector(along, ahead).addScaledVector(pole, aside)
}
