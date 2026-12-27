import { type ReactNode, useId, useLayoutEffect, useRef } from 'react'
import { CloseButton } from './Button.tsx'

export interface SidePanelProps {
  title: string
  /** What kind of thing it is about: «Agente», «Sala». */
  kind?: string
  /** Without it, the panel is always there. With it, Escape closes it too. */
  onClose?: () => void
  /**
   * The keyboard goes into it when it opens, and back to where it was when it closes. For whoever
   * has opened it with the keyboard; pressing something in the office with the mouse moves nobody.
   */
  takesFocus?: boolean
  /** What is always in sight at the bottom: the button that the panel is for. */
  footer?: ReactNode
  children: ReactNode
}

/**
 * A sheet next to the office. Unlike a dialog, everything else can still be used. Give it a `key`
 * with what it is about: then to open another thing is to open another panel, and it starts again.
 */
export function SidePanel({
  title,
  kind,
  onClose,
  takesFocus = false,
  footer,
  children,
}: SidePanelProps) {
  const id = useId()
  const panel = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  /** Asked while it closes it would be late: the button that had the keyboard may be gone. */
  const hasKeyboard = useRef(false)
  const cameFrom = useRef<Element | null>(null)

  // In layout and not later: on closing, the panel is still on the page, and the keyboard goes
  // straight from it to where it was. Going through nowhere, a screen reader would start to read all.
  useLayoutEffect(() => {
    const giveBack = () => {
      // If the person has gone somewhere else meanwhile, they stay there.
      if (hasKeyboard.current && cameFrom.current instanceof HTMLElement) cameFrom.current.focus()
    }
    // Another panel goes on in the same place. Giving it back on leaving is not enough then: when what
    // had the keyboard is still on the page, React takes it there again after drawing.
    if (!takesFocus) return giveBack()
    cameFrom.current = document.activeElement
    heading.current?.focus()
    return giveBack
  }, [takesFocus])

  return (
    <section
      ref={panel}
      aria-labelledby={id}
      // All of it scrolls, and not only what is under the title: the arrows work as soon as it opens.
      // Without a cross there may be nothing to press inside, and the keyboard has to get in anyway.
      tabIndex={onClose ? -1 : 0}
      className="-outline-offset-2 flex min-h-0 flex-col overflow-y-auto border-line bg-card max-lg:border-t lg:border-l"
      onFocus={() => {
        hasKeyboard.current = true
      }}
      onBlur={({ relatedTarget }) => {
        // Without anywhere to go it has not left: it is the window that has, or what had it is gone.
        if (relatedTarget && !panel.current?.contains(relatedTarget)) hasKeyboard.current = false
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || !onClose) return
        // A menu that is open inside goes first, and that is up to the browser.
        if (event.currentTarget.querySelector(':popover-open')) return
        event.preventDefault()
        onClose()
      }}
    >
      <header className="sticky top-0 z-10 flex shrink-0 items-start gap-2 bg-card px-6 pt-5 pb-3">
        <div className="min-w-0 flex-1">
          {kind && <p className="lettering-label text-sm text-soft">{kind}</p>}
          <h2 ref={heading} id={id} tabIndex={-1} className="lettering-title text-lg outline-none">
            {title}
          </h2>
        </div>
        {onClose && <CloseButton onClick={onClose} className="-my-1.5 -mr-3" />}
      </header>
      <div className="flex-1 px-6 pb-6">{children}</div>
      {footer && (
        <div className="sticky bottom-0 flex shrink-0 flex-wrap gap-3 border-line border-t bg-card px-6 py-4">
          {footer}
        </div>
      )}
    </section>
  )
}

/** The office, or the editor, with its panel: beside it on a desk and under it on a phone. */
export function WithPanel({ panel, children }: { panel: ReactNode; children: ReactNode }) {
  return (
    <div className="grid h-full grid-rows-[minmax(12rem,45%)_minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_22.5rem] lg:grid-rows-[minmax(0,1fr)]">
      <div className="relative isolate min-w-0 overflow-hidden">{children}</div>
      {panel}
    </div>
  )
}
