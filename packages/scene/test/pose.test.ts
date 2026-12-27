import type { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { AGENT, buildOf, heightOf } from '../src/figures/body.ts'
import { type ArmsName, mix, type Post, posture, walking } from '../src/figures/poses.ts'
import { jointsOf } from '../src/figures/skeleton.ts'

const PERSON = buildOf('regular')
const DESK: Post = { seat: 0.47, desk: { height: 0.74, away: 0.35 } }
const FLOOR: Post = { seat: null, desk: null }
const ARMS: ArmsName[] = [
  'rest',
  'keys',
  'together',
  'raised',
  'holdingHead',
  'hanging',
  'behindHead',
  'straight',
]
const far = (a: Vector3, b: Vector3) => a.distanceTo(b)

describe('the body', () => {
  it('has human proportions, and the ones of the catalogue', () => {
    expect(heightOf(PERSON)).toBeCloseTo(1.72, 2)
    expect(heightOf(AGENT)).toBeCloseTo(1.3, 2)
    // About seven and a half heads, as a grown-up person has.
    expect(heightOf(PERSON) / (2 * PERSON.head[1])).toBeGreaterThan(6.8)
    expect(heightOf(PERSON) / (2 * PERSON.head[1])).toBeLessThan(7.8)
  })

  it.each([
    ['a person', PERSON],
    ['an agent', AGENT],
  ])('%s never stretches a bone, whatever the pose', (_name, build) => {
    const poses = [DESK, FLOOR].flatMap((post) => ARMS.map((arms) => posture(build, post, arms)))
    for (let phase = 0; phase < 1; phase += 0.07) poses.push(walking(build, phase, 1))
    for (const pose of poses) {
      const { shoulders, elbows, wrists, hips, knees, ankles } = jointsOf(build, pose)
      for (const side of [0, 1] as const) {
        expect(far(shoulders[side], elbows[side])).toBeCloseTo(build.upperArm, 3)
        expect(far(elbows[side], wrists[side])).toBeLessThan(build.foreArm + 0.002)
        expect(far(hips[side], knees[side])).toBeCloseTo(build.thigh, 3)
        expect(far(knees[side], ankles[side])).toBeLessThan(build.shin + 0.002)
        expect(ankles[side].y).toBeGreaterThan(build.ankle - 0.005)
      }
    }
  })
})

describe('postures', () => {
  it('sits on the seat, with the knees in front and the hands on the desk when it types', () => {
    const { hips, knees, wrists } = jointsOf(PERSON, posture(PERSON, DESK, 'keys'))
    expect(hips[0].y).toBeGreaterThan(0.5)
    expect(hips[0].y).toBeLessThan(0.62)
    expect(knees[0].z).toBeGreaterThan(0.3)
    for (const wrist of wrists) {
      expect(wrist.y).toBeGreaterThan(0.74)
      expect(wrist.y).toBeLessThan(0.86)
      expect(wrist.z).toBeGreaterThan(0.35)
    }
  })

  it('stands on its feet', () => {
    const { ankles, head } = jointsOf(PERSON, posture(PERSON, FLOOR, 'rest'))
    expect(ankles[0].y).toBeCloseTo(PERSON.ankle, 2)
    expect(head.y).toBeGreaterThan(1.55)
  })

  it('raises a hand over its head to ask for permission', () => {
    for (const post of [DESK, FLOOR]) {
      const { wrists, head } = jointsOf(AGENT, posture(AGENT, post, 'raised'))
      expect(Math.max(wrists[0].y, wrists[1].y)).toBeGreaterThan(head.y)
    }
  })

  it('walks with one foot in front of the other, and changes', () => {
    const ahead = (phase: number) => {
      const { ankles } = jointsOf(AGENT, walking(AGENT, phase, 1))
      return ankles[0].z - ankles[1].z
    }
    const steps = Array.from({ length: 20 }, (_, i) => ahead(i / 20))
    expect(Math.max(...steps)).toBeGreaterThan(0.25)
    expect(Math.min(...steps)).toBeLessThan(-0.25)
  })

  it('goes from one to another little by little', () => {
    const [a, b] = [posture(AGENT, DESK, 'rest'), posture(AGENT, FLOOR, 'rest')]
    const half = mix(a, b, 0.5)
    expect([...mix(a, b, 0)]).toEqual([...a])
    expect([...mix(a, b, 1)]).toEqual([...b])
    expect(half[1]).toBeCloseTo(((a[1] ?? 0) + (b[1] ?? 0)) / 2)
  })
})
