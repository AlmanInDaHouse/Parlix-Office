import type { PieceId } from '@office/contracts'
import { type PieceSpec, pieceSpec } from '../catalog/index.ts'

/** A piece from a newer version, or one that was removed from the catalogue. */
const unknownPiece = (id: PieceId): PieceSpec => ({
  id,
  name: id,
  category: 'figure',
  size: { w: 0.6, d: 0.6, h: 0.6 },
  mount: 'floor',
  surface: null,
  seat: null,
  stands: null,
  blocks: true,
  tintable: true,
})

/** The measures of a piece, also when this version does not know it. */
export const specOf = (id: PieceId): PieceSpec => pieceSpec(id) ?? unknownPiece(id)
