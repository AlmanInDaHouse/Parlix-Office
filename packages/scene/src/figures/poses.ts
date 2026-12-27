import type { Build } from './body.ts'

type Point = readonly [number, number, number]

/**
 * A pose is where the hips, the hands and the feet are, and how the back and the head are turned; the
 * elbows and the knees follow (see skeleton.ts). In metres, looking towards +z, with the left on +x.
 * It is a plain list of numbers so that going from one pose to another is just mixing them.
 */
export type Pose = Float32Array

/** Where each thing is in that list. */
export const AT = {
  hips: 0,
  lean: 3,
  twist: 4,
  look: 5,
  nod: 6,
  leftHand: 7,
  rightHand: 10,
  leftFoot: 13,
  rightFoot: 16,
  leftTip: 19,
  rightTip: 20,
  leftElbow: 21,
  rightElbow: 24,
} as const
const LENGTH = 27

interface Parts {
  hips: Point
  lean: number
  nod: number
  hands: readonly [Point, Point]
  feet: readonly [Point, Point]
  tips?: readonly [number, number]
  /** Which way each elbow points. */
  elbows?: readonly [Point, Point]
}

const ELBOWS: readonly [Point, Point] = [
  [0.45, -0.75, -0.4],
  [-0.45, -0.75, -0.4],
]

function toPose({ hips, lean, nod, hands, feet, tips = [0, 0], elbows = ELBOWS }: Parts): Pose {
  const pose = new Float32Array(LENGTH)
  pose.set(hips, AT.hips)
  pose[AT.lean] = lean
  pose[AT.nod] = nod
  pose.set(hands[0], AT.leftHand)
  pose.set(hands[1], AT.rightHand)
  pose.set(feet[0], AT.leftFoot)
  pose.set(feet[1], AT.rightFoot)
  pose.set(tips, AT.leftTip)
  pose.set(elbows[0], AT.leftElbow)
  pose.set(elbows[1], AT.rightElbow)
  return pose
}

export function mix(from: Pose, to: Pose, amount: number): Pose {
  return from.map((value, i) => value + ((to[i] ?? 0) - value) * amount)
}

/** What there is where a figure stays: a chair or the floor, and maybe a table within reach. */
export interface Post {
  /** Height of the seat. Null when it stands. */
  seat: number | null
  /** Height of the table, and how far its edge is. */
  desk: { height: number; away: number } | null
}

/** What the arms do. It is what tells one state from another in a figure without a face. */
export type ArmsName =
  'rest' | 'keys' | 'together' | 'raised' | 'holdingHead' | 'hanging' | 'behindHead' | 'straight'

const both = ([x, y, z]: Point): [Point, Point] => [
  [x, y, z],
  [-x, y, z],
]

/** Still: sitting or standing, with the arms in one of those ways. */
export function posture(build: Build, post: Post, arms: ArmsName): Pose {
  const { hips, feet } = post.seat === null ? standingLegs(build) : sittingLegs(build, post.seat)
  const [, hipY, hipZ] = hips
  const isSitting = post.seat !== null
  const { shoulder, spine, neck, head, girth } = build
  /** A point fixed to the trunk, which moves with it when it leans. */
  const onTrunk = (lean: number, [x, y, z]: Point): Point => [
    x,
    hipY + y * Math.cos(lean) - z * Math.sin(lean),
    hipZ + y * Math.sin(lean) + z * Math.cos(lean),
  ]
  const headY = spine + neck
  const reach = build.upperArm + build.foreArm
  const table = post.desk && post.desk.away < reach ? post.desk : null
  const lap: Point = [0.1 * Math.sqrt(girth), hipY + 0.1 * girth + 0.02, hipZ + 0.26]
  const down: Point = [shoulder + 0.055, hipY - 0.05 * (1 + (1 - girth)), hipZ + 0.03]

  switch (arms) {
    case 'keys': {
      // Without a table in front, someone who works standing is someone who explains something.
      if (!table) {
        return toPose({
          hips,
          feet,
          lean: 0.03,
          nod: 0.05,
          hands: [down, onTrunk(0.03, [-0.17, spine * 0.62, 0.23])],
        })
      }
      const hands = both([0.1, table.height + 0.035, table.away + 0.08])
      return toPose({ hips, feet, lean: 0.14, nod: 0.12, hands })
    }
    case 'together': {
      const hands = table
        ? both([0.04, table.height + 0.04, table.away + 0.06])
        : both([0.03, hipY + 0.09, hipZ + 0.17])
      return toPose({ hips, feet, lean: 0.04, nod: -0.08, hands })
    }
    case 'raised': {
      const other: Point = table ? [0.12, table.height + 0.035, table.away + 0.06] : down
      const up = onTrunk(0, [-shoulder - 0.05, spine + reach * 0.86, 0.06])
      return toPose({
        hips,
        feet,
        lean: 0,
        nod: -0.1,
        hands: [isSitting && !table ? lap : other, up],
        elbows: [ELBOWS[0], [-0.9, -0.2, 0.2]],
      })
    }
    case 'holdingHead': {
      const lean = isSitting ? 0.24 : 0.1
      const hands = both([0, 0, 0]).map((_, side) =>
        onTrunk(lean, [(side === 0 ? 1 : -1) * head[0] * 0.95, headY - 0.02, head[2] * 0.75]),
      ) as [Point, Point]
      return toPose({
        hips,
        feet,
        lean,
        nod: 0.42,
        hands,
        elbows: both([0.5, -0.7, 0.5]),
      })
    }
    case 'hanging':
      return toPose({ hips, feet, lean: 0.12, nod: 0.5, hands: both(down) })
    case 'behindHead': {
      const lean = isSitting ? -0.2 : -0.06
      const hands = both([0, 0, 0]).map((_, side) =>
        onTrunk(lean, [(side === 0 ? 1 : -1) * 0.05, headY + 0.01, -head[2] * 1.05]),
      ) as [Point, Point]
      return toPose({ hips, feet, lean, nod: -0.06, hands, elbows: both([1, 0.1, 0.25]) })
    }
    case 'straight':
      return toPose({
        hips,
        feet,
        lean: 0,
        nod: 0,
        hands: both(isSitting ? [lap[0], lap[1], lap[2] + 0.04] : [shoulder + 0.03, down[1], hipZ]),
      })
    case 'rest':
      return toPose({
        hips,
        feet,
        lean: isSitting ? -0.05 : 0.01,
        nod: 0.06,
        hands: both(isSitting ? lap : down),
      })
  }
}

function standingLegs({ ankle, shin, thigh, hip }: Build) {
  const hips: Point = [0, ankle + shin + thigh - 0.008, 0]
  const feet: [Point, Point] = [
    [hip * 1.05, ankle, 0.02],
    [-hip * 1.05, ankle, -0.02],
  ]
  return { hips, feet }
}

function sittingLegs({ ankle, shin, thigh, hip, girth }: Build, seat: number) {
  const hipY = seat + 0.09 * Math.sqrt(girth)
  const hipZ = -0.05
  // Feet on the floor when they get there. Otherwise they hang from the edge of the seat.
  const kneeY = Math.max(ankle + shin, hipY - 0.05)
  const drop = Math.min(thigh, Math.abs(hipY - kneeY))
  const kneeZ = hipZ + Math.sqrt(thigh ** 2 - drop ** 2)
  const isHanging = kneeY > ankle + shin
  const footY = isHanging ? kneeY - shin : ankle
  const feet: [Point, Point] = [
    [hip * 1.1, footY, kneeZ + (isHanging ? -0.03 : 0.03)],
    [-hip * 1.1, footY, kneeZ - (isHanging ? 0.03 : 0.05)],
  ]
  return { hips: [0, hipY, hipZ] as Point, feet }
}

/** How far each foot goes in front and behind in a normal step. */
export const strideOf = ({ shin, thigh }: Build) => 0.46 * (shin + thigh)

/** One moment of walking. `phase` goes from 0 to 1 in two steps; `pace`, how long they are. */
export function walking(build: Build, phase: number, pace: number): Pose {
  const { ankle, shin, thigh, hip, shoulder, girth } = build
  const reach = strideOf(build) * pace
  const foot = (at: number): { z: number; y: number; tip: number } => {
    const t = ((at % 1) + 1) % 1
    // On the floor it goes back at the speed of the walk; in the air it comes forward faster.
    if (t < 0.58) {
      const u = t / 0.58
      return { z: reach * (1 - 2 * u), y: 0, tip: u > 0.7 ? -(u - 0.7) * 1.6 : 0.25 * (1 - u) ** 6 }
    }
    const u = (t - 0.58) / 0.42
    return {
      z: reach * (2 * (u * u * (3 - 2 * u)) - 1),
      y: 0.11 * (shin + thigh) * Math.sin(Math.PI * u),
      tip: -0.48 * (1 - u) ** 2 + 0.25 * u ** 4,
    }
  }
  const [left, right] = [foot(phase), foot(phase + 0.5)]
  // The body goes down when the feet are apart: the legs do not grow.
  const dip = Math.max(left.z ** 2, right.z ** 2) / (2 * (shin + thigh))
  const hipY = ankle + shin + thigh - 0.012 - dip
  const swing = 0.62 * reach
  const hand = (side: 1 | -1, other: number): Point => [
    side * (shoulder + 0.05),
    hipY - 0.03 * (1 + (1 - girth)) + 0.12 * Math.abs(other) * pace,
    0.05 + (other / Math.max(reach, 1e-3)) * swing,
  ]
  const pose = toPose({
    hips: [0, hipY, 0],
    lean: 0.05 + 0.05 * pace,
    nod: 0,
    hands: [hand(1, right.z), hand(-1, left.z)],
    feet: [
      [hip * 0.8, ankle + left.y, left.z],
      [-hip * 0.8, ankle + right.y, right.z],
    ],
    tips: [left.tip, right.tip],
  })
  pose[AT.twist] = (0.12 * pace * (left.z - right.z)) / Math.max(2 * reach, 1e-3)
  return pose
}
