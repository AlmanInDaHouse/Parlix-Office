import { useEffect, useRef } from 'react'
import { cx } from '../ui/index.ts'
import { useSession } from './session.ts'

/** The page before this one. None when the app opens: there the keyboard stays where it is. */
let last: string | null = null

/**
 * The title of a page, one on each. On arriving from another one the keyboard goes to it, so that a
 * screen reader says where they are now, as it does when a page loads.
 */
export function PageTitle({
  children,
  tab = children,
  isHidden,
}: {
  children: string
  /** What the window is called, before the name of the company, when it is not the same. */
  tab?: string
  isHidden?: boolean
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const { organization } = useSession()

  useEffect(() => {
    document.title = `${tab} · ${organization.name}`
  }, [tab, organization.name])
  useEffect(() => {
    if (last !== null && last !== children) heading.current?.focus()
    last = children
  }, [children])

  return (
    <h1
      ref={heading}
      tabIndex={-1}
      className={cx('outline-none', isHidden ? 'sr-only' : 'lettering-title text-2xl')}
    >
      {children}
    </h1>
  )
}
