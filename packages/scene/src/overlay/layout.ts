export type TagSize = 'full' | 'label' | 'icon'

/** A bubble that has to go over something: the point it speaks of, and how big it can be. */
export interface TagBox {
  id: string
  /** The top of the head, in pixels of the canvas. */
  x: number
  y: number
  /** The lower, the more it matters. The first ones choose their place. Below zero, it is pointed at. */
  rank: number
  /** From the one that says most to the smallest. */
  sizes: readonly { name: TagSize; w: number; h: number }[]
}

export interface TagPlace {
  id: string
  size: TagSize
  left: number
  top: number
  w: number
  h: number
  /** From the bottom of the bubble to the head. */
  stem: number
  /** Where the tail comes out, from the left side of the bubble. */
  tail: number
  /** The higher, the more on top: also over the line of one that had to go up. */
  layer: number
  isHidden: boolean
}

/** Something that is better not covered: the heads of the others. */
export type Box = Pick<TagPlace, 'left' | 'top' | 'w' | 'h'>

const STEM = 9
const EDGE = 4
const GAP = 4
const MOST_URGENT = 3
/** The tail never comes out of a corner. */
const CORNER = 11

/**
 * Finds room for every bubble. Each one starts right over its head; if somebody is already there it
 * goes to a side or up, and if there is still no room it says less. In a crowd, only the ones that
 * matter most keep their words.
 */
export function placeTags(
  tags: readonly TagBox[],
  view: { width: number; height: number },
  avoid: readonly Box[] = [],
): TagPlace[] {
  const sorted = [...tags].sort(
    (a, b) => a.rank - b.rank || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )
  // All the ones that matter the same have words, or none of them: otherwise it would look like news.
  const levels = [...new Set(sorted.map(({ rank }) => Math.floor(rank)))].reverse()
  // The most urgent ones never lose them, unless they are a crowd themselves.
  const urgent = sorted.filter(({ rank }) => Math.floor(rank) === levels.at(-1)).length
  if (urgent > MOST_URGENT) levels.push(Number.NEGATIVE_INFINITY)
  let best: ReturnType<typeof tryToPlace> | null = null
  for (const level of levels) {
    const attempt = tryToPlace(
      sorted.map((tag) =>
        Math.floor(tag.rank) <= level ? tag : { ...tag, sizes: tag.sizes.slice(-1) },
      ),
      view,
      avoid,
    )
    // Saying less is only worth it when it leaves fewer on top of each other.
    if (!best || attempt.clashes < best.clashes) best = attempt
    if (best.clashes === 0) break
  }
  return tags.map(({ id }) => best?.places.get(id) as TagPlace)
}

const isApart = (a: Box, b: Box, gap: number) =>
  a.left >= b.left + b.w + gap ||
  b.left >= a.left + a.w + gap ||
  a.top >= b.top + b.h + gap ||
  b.top >= a.top + a.h + gap

function tryToPlace(
  tags: readonly TagBox[],
  view: { width: number; height: number },
  avoid: readonly Box[],
) {
  const placed: TagPlace[] = []
  const places = new Map<string, TagPlace>()
  let clashes = 0

  for (const [i, tag] of tags.entries()) {
    const { id, x, y, sizes } = tag
    const layer = tags.length - i
    const isOut = x < -20 || x > view.width + 20 || y < -20 || y > view.height + 60
    let chosen: TagPlace | null = null
    for (const { name, w, h } of isOut ? [] : sizes) {
      const at = (tail: number, stem: number): TagPlace => {
        const left = Math.max(EDGE, Math.min(view.width - w - EDGE, x - tail))
        const top = Math.max(EDGE, y - stem - h)
        return {
          id,
          size: name,
          left,
          top,
          w,
          h,
          stem: Math.max(0, y - top - h),
          tail: Math.min(w - CORNER, Math.max(CORNER, x - left)),
          layer,
          isHidden: false,
        }
      }
      const tails = [0.5, 0.24, 0.76, 0, 1].map((part) =>
        Math.min(w - CORNER, Math.max(CORNER, w * part)),
      )
      // A small one can go further up than a big one before it stops being clear whose it is.
      const floors = name === 'icon' ? [0, 0.6, 1, 1.6, 2, 3, 4, 5] : [0, 0.6, 1, 2]
      const free = floors
        .flatMap((up) => tails.map((tail) => at(tail, STEM + up * (h + GAP))))
        .filter((place) => placed.every((other) => isApart(place, other, GAP)))
      // The one that is pointed at stays under the cursor, whoever is behind.
      const isClear = (place: TagPlace) =>
        tag.rank < 0 || avoid.every((head) => isApart(place, head, 0))
      chosen = free.find(isClear) ?? free[0] ?? null
      if (chosen) break
      // Not even the smallest one fits: they overlap, and the one that matters most stays on top.
      if (name === sizes.at(-1)?.name) {
        chosen = at(w / 2, STEM)
        clashes++
      }
    }
    if (!chosen) {
      const { name, w, h } = sizes.at(-1) ?? { name: 'icon' as const, w: 0, h: 0 }
      const nowhere = { left: x, top: y, w, h, stem: 0, tail: 0, layer }
      places.set(id, { id, size: name, ...nowhere, isHidden: true })
      continue
    }
    placed.push(chosen)
    places.set(id, chosen)
  }
  return { places, clashes }
}
