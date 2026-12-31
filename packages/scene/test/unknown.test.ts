import { OfficePlan } from '@office/contracts'
import { brisaNorte } from '@office/testkit'
import { describe, expect, it } from 'vitest'
import { framePose, project, VIEW_ANGLES } from '../src/camera/rig.ts'
import { footprintOf } from '../src/geometry/footprint.ts'
import { worldBounds } from '../src/geometry/world.ts'
import { pick } from '../src/input/pick.ts'
import { drawingOf } from '../src/pieces/registry.ts'
import { specOf } from '../src/pieces/specs.ts'
import { object } from './floors.ts'

const SIZE = { width: 1200, height: 800 }
const TO_CAMERA = { x: 1, z: 1 }
const [floor] = brisaNorte.plan.floors
if (!floor) throw new Error('Falta la planta')

/** A plan saved by a newer version: it has a kind of furniture that this one has never heard of. */
const strange = {
  ...object('nueva', 'desk.standing-2031', [2, 2], {
    rotation: 90,
    ref: { type: 'device', id: 'equipo-de-otra-version' },
  }),
  color: '#aa3355',
}

describe('a piece that this version does not know', () => {
  const placed = footprintOf(strange, floor, TO_CAMERA)

  it('is a valid part of a plan, that is read without losing or changing anything of it', () => {
    const plan = {
      ...brisaNorte.plan,
      floors: [{ ...floor, objects: [...floor.objects, strange] }],
    }
    const read = OfficePlan.parse(structuredClone(plan))
    expect(read.floors[0]?.objects.at(-1)).toEqual(strange)
  })

  it('takes its place with all its data: which one it is, its colour and what it stands for', () => {
    expect(placed.object).toBe(strange)
    expect(placed).toMatchObject({ x: 1, z: 1, bottom: 0, top: 0.6, w: 0.6, d: 0.6, blocks: true })
    expect(placed.rotation).toBeCloseTo(Math.PI / 2)
  })

  // The contract takes any name, and these are in every object of JavaScript.
  it.each(['constructor', 'valueOf', '__proto__'])('is one as well if it is called %s', (id) => {
    expect(drawingOf(id).solids).toHaveLength(1)
    expect(specOf(id)).toMatchObject({ size: { w: 0.6, d: 0.6, h: 0.6 } })
  })

  it('has a body, and can be pressed like the others', () => {
    expect(drawingOf(strange.piece).solids).toHaveLength(1)
    const pose = framePose(worldBounds(floor), SIZE, VIEW_ANGLES.isometric)
    const at = project(pose, SIZE, { x: 1, y: 0.6, z: 1 })
    expect(pick(pose, SIZE, at, { floor, footprints: [placed], figures: [] })).toEqual({
      type: 'device',
      id: 'equipo-de-otra-version',
    })
  })
})
