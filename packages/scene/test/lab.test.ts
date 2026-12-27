import { OfficePlan } from '@office/contracts'
import { brisaNorte } from '@office/testkit'
import { describe, expect, it } from 'vitest'
import { furnish } from '../lab/furnish.ts'
import { pieceSpec } from '../src/catalog/index.ts'
import { footprintOf } from '../src/geometry/footprint.ts'

describe('the furnished office of the lab', () => {
  const plan = furnish(brisaNorte.plan)
  const [floor] = plan.floors
  if (!floor) throw new Error('sin planta')

  it('is a valid plan that only uses pieces of the catalogue', () => {
    expect(OfficePlan.safeParse(plan).error?.issues ?? []).toEqual([])
    expect(floor.objects.filter(({ piece }) => !pieceSpec(piece))).toEqual([])
  })

  it('does not put two pieces that block the way in the same place', () => {
    const solid = floor.objects
      .map((object) => footprintOf(object, floor, { x: 1, z: 1 }))
      .filter(({ blocks }) => blocks)
      .map(({ object, x, z, rotation, w, d }) => {
        const turned = Math.abs(Math.sin(rotation)) > 0.5
        const [halfX, halfZ] = turned ? [d / 2, w / 2] : [w / 2, d / 2]
        // Chairs go under tables on purpose.
        return { id: object.id, x, z, halfX, halfZ, isChair: /chair|stool/.test(object.piece) }
      })
    const clashes = solid.flatMap((a, i) =>
      solid
        .slice(i + 1)
        .filter(
          (b) =>
            !a.isChair &&
            !b.isChair &&
            Math.abs(a.x - b.x) < a.halfX + b.halfX - 0.02 &&
            Math.abs(a.z - b.z) < a.halfZ + b.halfZ - 0.02,
        )
        .map((b) => `${a.id} con ${b.id}`),
    )
    expect(clashes).toEqual([])
  })
})
