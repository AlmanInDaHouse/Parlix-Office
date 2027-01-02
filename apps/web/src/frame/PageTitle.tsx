import { cx } from '../ui/index.ts'
import { useArrival } from './arrival.ts'
import { useSession } from './session.ts'

/** The title of a page, one on each. It goes first: what comes after it knows then who has arrived. */
export function PageTitle({
  children,
  tab = children,
  page = children,
  isHidden,
}: {
  children: string
  /** What the window is called, before the name of the company, when it is not the same. */
  tab?: string
  /** For one whose title can change while somebody is in it. See `useArrival`. */
  page?: string
  isHidden?: boolean
}) {
  const { organization } = useSession()
  const heading = useArrival(page, `${tab} · ${organization.name}`)
  return (
    <h1
      ref={heading}
      tabIndex={-1}
      className={cx(
        // Also when a panel covers the page on a phone: for whoever hears it, it is still this page.
        'wrap-break-word visible outline-none',
        isHidden ? 'sr-only' : 'lettering-title text-2xl',
      )}
    >
      {children}
    </h1>
  )
}
