import { PIECES } from './pieces.ts'

export const catalogJson = () =>
  `${JSON.stringify(
    {
      $comment: 'Generado con «pnpm catalog:generate» desde src/catalog/pieces.ts. No lo edites.',
      units: 'meters',
      pieces: PIECES,
    },
    null,
    2,
  )}\n`
