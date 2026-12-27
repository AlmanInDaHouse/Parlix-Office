/** Whoever had the keyboard is not on the page any more. */
export const isNowhere = () =>
  document.activeElement === null || document.activeElement === document.body

/** Something on the page and what is around it that can have the keyboard too, from the inside out. */
export function placesFrom(start: EventTarget | null) {
  const places: HTMLElement[] = []
  let node = start instanceof HTMLElement && start !== document.body ? start : null
  for (; node; node = node.parentElement) {
    if (node === start || node.hasAttribute('tabindex')) places.push(node)
  }
  return places
}

/**
 * Takes the keyboard to the first of these that is still there. With nobody having it, a screen reader
 * goes quiet and the next Tab starts again from the top of the page.
 */
export function giveKeyboard(places: readonly HTMLElement[]) {
  const go = () => {
    for (const place of places) {
      if (document.activeElement !== place) place.focus()
      if (document.activeElement === place) return
    }
  }
  go()
  // This is asked while things are leaving the page. A question that is still closing lets nothing else
  // have the keyboard, and the place it has just gone to may be the next one to leave.
  queueMicrotask(() => {
    if (isNowhere()) go()
  })
}
