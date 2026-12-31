import { useEffect, useLayoutEffect, useRef } from 'react'

/** The page before this one. None when the app opens: there the keyboard stays where it is. */
let last: string | null = null

/**
 * For the title of a page, whatever its kind. On arriving from another one the keyboard goes to it, so
 * that a screen reader says where they are now, as it does when a page loads. That goes also for the
 * page that nobody has asked for: the one that says that there is no access any more.
 */
export function useArrival(title: string | undefined, tab: string) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    document.title = tab
  }, [tab])
  // Before anything else of the page takes it, and before it is given to what is around.
  useLayoutEffect(() => {
    if (!title) return
    if (last !== null && last !== title) heading.current?.focus()
    last = title
  }, [title])
  return heading
}
