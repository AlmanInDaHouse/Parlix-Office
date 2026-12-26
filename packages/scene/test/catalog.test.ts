import { readFileSync } from 'node:fs'
import { PieceId } from '@office/contracts'
import { brisaNorte } from '@office/testkit'
import { describe, expect, it } from 'vitest'
import { PIECES, pieceSpec } from '../src/catalog/index.ts'
import { catalogJson } from '../src/catalog/json.ts'

describe('the catalogue', () => {
  it('has valid ids, once each', () => {
    const ids = PIECES.map((piece) => piece.id)
    expect(ids.filter((id) => !PieceId.safeParse(id).success)).toEqual([])
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('keeps real measures: nothing stands higher than itself', () => {
    const wrong = PIECES.filter(
      ({ size, surface, seat }) =>
        Math.min(size.w, size.d, size.h) <= 0 ||
        Math.max(size.w, size.d, size.h) > 4 ||
        (surface ?? 0) > size.h ||
        (seat ?? 0) > size.h,
    )
    expect(wrong).toEqual([])
  })

  it('knows every piece of the example office', () => {
    const used = brisaNorte.plan.floors.flatMap((floor) => floor.objects.map(({ piece }) => piece))
    expect(used.filter((id) => !pieceSpec(id))).toEqual([])
  })

  it('has catalog.json up to date for the video scan', () => {
    const file = readFileSync(new URL('../catalog.json', import.meta.url), 'utf8')
    expect(file.replaceAll('\r\n', '\n'), 'ejecuta «pnpm catalog:generate»').toBe(catalogJson())
  })
})
