import type { PieceId } from '@office/contracts'
import { useEffect, useState } from 'react'
import { Pictures } from './pictures.ts'
import { openStudio } from './studio.ts'

const pictures = new Pictures(openStudio)

/**
 * A small picture of a piece, to choose it from a list. It has no words: whoever shows it says next to
 * it what it is. While there is none, it leaves its place empty.
 */
export function PiecePreview({ piece, className }: { piece: PieceId; className?: string }) {
  const [picture, setPicture] = useState<{ piece: PieceId; url: string } | null>(null)
  useEffect(() => {
    let isHere = true
    pictures.of(piece).then(
      (url) => isHere && setPicture({ piece, url }),
      // Without a graphics card there are no pictures, and the name is enough to choose.
      () => {},
    )
    return () => {
      isHere = false
    }
  }, [piece])
  if (picture?.piece !== piece) return <span className={className} aria-hidden />
  return <img className={className} src={picture.url} alt="" draggable={false} />
}
