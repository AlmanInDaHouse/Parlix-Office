import { useLayoutEffect, useRef } from 'react'

/** The page before this one. None when the app opens: there the keyboard stays where it is. */
let last: string | null = null

/**
 * For the title of a page, whatever its kind. On arriving from another one the keyboard goes to it, so
 * that a screen reader says where they are now, as it does when a page loads. That goes also for the
 * page that nobody has asked for: the one that says that there is no access any more.
 *
 * `page` is what makes it another page. It is its title, unless that can change while somebody is in it: then
 * the keyboard would go back to the top in the middle of a word.
 */
export function useArrival(page: string | undefined, tab: string) {
  const heading = useRef<HTMLHeadingElement>(null)
  // At once, and not a moment later: whoever hears where they are hears also what the window is called.
  useLayoutEffect(() => {
    document.title = tab
  }, [tab])
  // Before anything else of the page takes it, and before it is given to what is around.
  useLayoutEffect(() => {
    if (!page) return
    if (last !== null && last !== page) heading.current?.focus()
    last = page
  }, [page])
  return heading
}
