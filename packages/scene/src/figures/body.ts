import type { Avatar } from '@office/contracts'

/** The bones of a body, in metres. Everything else is measured on them. */
export interface Build {
  /** Height of the ankle over the floor. */
  ankle: number
  shin: number
  thigh: number
  /** From the middle to each leg. */
  hip: number
  /** From the hips to the line of the shoulders. */
  spine: number
  /** From the middle to each arm. */
  shoulder: number
  upperArm: number
  foreArm: number
  /** From the line of the shoulders to the middle of the head. */
  neck: number
  /** Half its width, its height and its depth. */
  head: readonly [number, number, number]
  /** How thick limbs and trunk are, next to a regular person. */
  girth: number
}

const REGULAR: Build = {
  ankle: 0.085,
  shin: 0.41,
  thigh: 0.42,
  hip: 0.09,
  spine: 0.49,
  shoulder: 0.176,
  upperArm: 0.285,
  foreArm: 0.255,
  neck: 0.197,
  head: [0.08, 0.118, 0.098],
  girth: 1,
}

/** People: the measures of a scale figure, the same height and three builds. */
export function buildOf(build: Avatar['build']): Build {
  if (build === 'slim') return { ...REGULAR, shoulder: 0.162, hip: 0.084, girth: 0.88 }
  if (build === 'broad') return { ...REGULAR, shoulder: 0.2, hip: 0.096, girth: 1.17 }
  return REGULAR
}

/** Agents: the wooden figure of a drawing studio. Smaller, with a big head and thin limbs. */
export const AGENT: Build = {
  ankle: 0.05,
  shin: 0.255,
  thigh: 0.265,
  hip: 0.07,
  spine: 0.36,
  shoulder: 0.138,
  upperArm: 0.215,
  foreArm: 0.2,
  neck: 0.22,
  head: [0.115, 0.15, 0.125],
  girth: 0.66,
}

export const heightOf = ({ ankle, shin, thigh, spine, neck, head }: Build) =>
  ankle + shin + thigh + spine + neck + head[1]
