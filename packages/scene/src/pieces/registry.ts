import type { PieceId } from '@office/contracts'
import { DRAWINGS } from './drawings/index.ts'
import { type Draw, type Drawing, Sketch } from './sketch.ts'
import { specOf } from './specs.ts'

/** What this version does not know is never lost: it shows its place, its size and its colour. */
const unknown: Draw = ({ size: { w, d, h } }) =>
  new Sketch().of('lacquer', { color: '#c9c8c2', tint: true }).box([0, h / 2, 0], [w, h, d])

const drawn = new Map<PieceId, Drawing>()

/** The bodies of a piece. They are made once and shared by every office on the page. */
export function drawingOf(id: PieceId): Drawing {
  const known = drawn.get(id)
  if (known) return known
  const drawing = (DRAWINGS[id] ?? unknown)(specOf(id)).draw()
  drawn.set(id, drawing)
  return drawing
}
