import type { Floor } from '@office/contracts'
import { type Footprint, footprintOf } from '../geometry/footprint.ts'
import { type FloorPoint, toWorld } from '../geometry/world.ts'
import { specOf } from '../pieces/specs.ts'
import type { Post } from './poses.ts'

/** Further than this, a table is not the one that somebody is sitting at. */
const REACH = 0.62

/** What there is under and in front of a figure: whether it sits, and where it puts its hands. */
export function postAt(floor: Floor, { x, z }: FloorPoint, rotation: number): Post {
  let seat: Post['seat'] = null
  const tables: { top: number; footprint: Footprint }[] = []
  for (const object of floor.objects) {
    const spec = specOf(object.piece)
    if (spec.seat === null && spec.surface === null) continue
    if (Math.hypot(toWorld(object.position.x) - x, toWorld(object.position.z) - z) > 3) continue
    const footprint = footprintOf(object, floor, { x: 1, z: 1 })
    if (spec.seat !== null && isOver(footprint, x, z)) seat = object.elevationMeters + spec.seat
    if (spec.surface !== null && spec.blocks) {
      tables.push({ top: object.elevationMeters + spec.surface, footprint })
    }
  }
  const [ahead, aside] = [Math.sin(rotation), Math.cos(rotation)]
  for (let away = 0.1; away <= REACH; away += 0.025) {
    const table = tables.find(({ footprint }) =>
      isOver(footprint, x + ahead * away, z + aside * away),
    )
    if (table) return { seat, desk: { height: table.top, away } }
  }
  return { seat, desk: null }
}

function isOver({ x, z, w, d, rotation }: Footprint, px: number, pz: number): boolean {
  const [dx, dz] = [px - x, pz - z]
  const [sin, cos] = [Math.sin(rotation), Math.cos(rotation)]
  return Math.abs(dx * cos - dz * sin) <= w / 2 && Math.abs(dx * sin + dz * cos) <= d / 2
}
