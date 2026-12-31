import { arrangeOffice, type Floor } from '@office/contracts'
import { brisaNorte } from '@office/testkit'
import { describe, expect, it } from 'vitest'
import { loadScene, piecesScene, statesScene } from '../lab/index.ts'
import { type Footprint, footprintOf } from '../src/geometry/footprint.ts'
import { wallParts } from '../src/geometry/walls.ts'
import { drawingOf } from '../src/pieces/registry.ts'
import { specOf } from '../src/pieces/specs.ts'
import { type Face, facesOf, topAt } from './faces.ts'

const TO_CAMERA = { x: 1, z: 1 }

const known = new Map<string, Face[]>()
function facesOfPiece(id: string): Face[] {
  const faces = known.get(id) ?? facesOf(drawingOf(id))
  known.set(id, faces)
  return faces
}

/** How high a piece reaches at a point of the floor, or null when it is not there. */
function heightAt({ object, x, z, rotation, bottom }: Footprint, px: number, pz: number) {
  const { w, d } = specOf(object.piece).size
  const [dx, dz] = [px - x, pz - z]
  if (Math.hypot(dx, dz) > Math.hypot(w, d) / 2) return null
  const [sin, cos] = [Math.sin(rotation), Math.cos(rotation)]
  const top = topAt(facesOfPiece(object.piece), dx * cos - dz * sin, dx * sin + dz * cos)
  return top === null ? null : bottom + top
}

const offices: [string, Floor | undefined][] = [
  ['Brisa Norte', brisaNorte.plan.floors[0]],
  ['the load of the laboratory', loadScene.plan.floors[0]],
  ['the pieces of the laboratory', piecesScene.plan.floors[0]],
  ['the states of the laboratory', statesScene.plan.floors[0]],
  [
    'the first plan of a company',
    arrangeOffice({
      name: 'Una empresa',
      orchestratorId: 'orquestador',
      departments: [6, 3, 9].map((size, index) => ({
        departmentId: `departamento-${index}`,
        name: `Departamento ${index}`,
        places: Array.from({ length: size }, () => null),
      })),
      meetingRooms: 2,
      kitchen: true,
    }).floors[0],
  ],
]

describe.each(offices)('in %s nothing is in the air', (_name, floor) => {
  if (!floor) throw new Error('Falta la planta')
  const placed = floor.objects.map((object) => footprintOf(object, floor, TO_CAMERA))
  const standing = (mount: string) =>
    placed.filter(({ object }) => specOf(object.piece).mount === mount)

  it('what goes on a table is on the top of one', () => {
    const things = standing('surface')
    expect(things.length).toBeGreaterThan(0)
    const floating = things.filter(({ object, x, z, bottom }) => {
      const under = placed.filter((other) => other.object !== object && other.bottom < bottom)
      const tops = under.map((other) => heightAt(other, x, z) ?? 0)
      return Math.abs(Math.max(0, ...tops) - bottom) > 0.007
    })
    expect(floating.map(({ object }) => object.id)).toEqual([])
  })

  it('what goes on a wall is against it, and not inside', () => {
    const parts = wallParts(floor, TO_CAMERA)
    const away = standing('wall').filter(({ x, z, rotation, d }) => {
      const [sin, cos] = [Math.sin(rotation), Math.cos(rotation)]
      const isFacingX = Math.abs(sin) > 0.5
      // From its back to the nearest face of a wall that has it in front.
      const gaps = parts
        .filter((part) => part.alongX !== isFacingX)
        .filter((part) => Math.abs(isFacingX ? z - part.z : x - part.x) <= part.length / 2)
        .map((part) => {
          const half = part.thickness / (part.material === 'glass' ? 4 : 2)
          const line = isFacingX ? (x - part.x) * sin : (z - part.z) * cos
          return line - half - d / 2
        })
      return Math.min(...gaps.map(Math.abs)) > 0.002
    })
    expect(away.map(({ object }) => object.id)).toEqual([])
  })
})
