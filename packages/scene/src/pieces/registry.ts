import type { PieceId } from '@office/contracts'
import type { PieceSpec } from '../catalog/index.ts'
import type { Drawing } from './sketch.ts'
import { specOf } from './specs.ts'
import { volumeOf } from './volumes.ts'

/**
 * Where the final drawing of each piece goes (spec 002). An entry here replaces its sober volume and
 * nothing else has to change: placing, lighting, picking and walking around it use its measures.
 *
 *   'chair.office': (spec) => new Sketch().of('fabric', { tint: true }).cushion(…).draw()
 */
const DRAWINGS: Partial<Record<PieceId, (spec: PieceSpec) => Drawing>> = {}

const drawn = new Map<PieceId, Drawing>()

/** The bodies of a piece. They are made once and shared by every office on the page. */
export function drawingOf(id: PieceId): Drawing {
  const known = drawn.get(id)
  if (known) return known
  const spec = specOf(id)
  const drawing = (DRAWINGS[id] ?? volumeOf)(spec)
  drawn.set(id, drawing)
  return drawing
}
