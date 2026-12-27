import { type ReactNode, useId, useLayoutEffect, useRef } from 'react'
import { CloseButton } from './Button.tsx'
import { giveKeyboard, isNowhere, placesFrom } from './keyboard.ts'

export interface SidePanelProps {
  title: string
  /** What kind of thing it is about: «Agente», «Sala». */
  kind?: string
  /** Without it, the panel is always there. With it, Escape closes it too. */
  onClose?: () => void
  /**
   * The keyboard goes into it when it opens. For whoever has opened it with the keyboard: pressing
   * something in the office with the mouse moves nobody. On closing, if it was inside, it always goes
   * back to where it came from.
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
  const top = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const foot = useRef<HTMLDivElement>(null)
  /** Asked while it closes it would be late: the button that had the keyboard may be gone. */
  const hasKeyboard = useRef(false)
  const cameFrom = useRef<HTMLElement[]>([])

  // In layout and not later: on closing, the panel is still on the page, and the keyboard goes
  // straight from it to where it was. Going through nowhere, a screen reader would start to read all.
  useLayoutEffect(() => {
    const node = panel.current
    const giveBack = () => {
      const now = document.activeElement
      // If the person has gone somewhere else meanwhile, they stay there. A dialog is not somewhere
      // else: it was opened from here, and it is closing too.
      const isHere =
        node?.contains(now) || ((isNowhere() || isInDialog(now)) && hasKeyboard.current)
      if (isHere) giveKeyboard(cameFrom.current)
      hasKeyboard.current = false
    }
    if (takesFocus) heading.current?.focus()
    // Another panel goes on in the same place. Giving it back on leaving is not enough then: when what
    // had the keyboard is still on the page, React takes it there again after drawing.
    else giveBack()
    return giveBack
  }, [takesFocus])

  // The title and the foot stay in sight, on top of the rest. The browser has to know how much they
  // take, or it would leave behind them what the keyboard comes to.
  const hasFoot = Boolean(footer)
  useLayoutEffect(() => {
    const [above, below] = [top.current, hasFoot ? foot.current : null]
    const observer = new ResizeObserver(() => {
      panel.current?.style.setProperty('--above', `${above?.offsetHeight ?? 0}px`)
      panel.current?.style.setProperty('--below', `${below?.offsetHeight ?? 0}px`)
    })
    if (above) observer.observe(above)
    if (below) observer.observe(below)
    return () => observer.disconnect()
  }, [hasFoot])

  return (
    <section
      ref={panel}
      aria-labelledby={id}
      // All of it scrolls, and not only what is under the title: the arrows work as soon as it opens.
      // Without a cross there may be nothing to press inside, and the keyboard has to get in anyway.
      tabIndex={onClose ? -1 : 0}
      className="-outline-offset-2 flex min-h-0 flex-col overflow-y-auto border-line bg-card tall:[scroll-padding-block:var(--above,0)_var(--below,0)] max-lg:border-t lg:border-l"
      onFocus={({ relatedTarget }) => {
        if (!hasKeyboard.current) cameFrom.current = placesFrom(relatedTarget)
        hasKeyboard.current = true
      }}
      onBlur={({ relatedTarget }) => {
        // Without anywhere to go it has not left: it is the window that has, or what had it is gone.
        const isOut = relatedTarget && !panel.current?.contains(relatedTarget)
        if (isOut && !isInDialog(relatedTarget)) hasKeyboard.current = false
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || !onClose) return
        // What is open inside goes first, a dialog or a menu, and that is up to the browser.
        if (event.currentTarget.querySelector(':modal, :popover-open')) return
        event.preventDefault()
        onClose()
      }}
    >
      <header
        ref={top}
        className="top-0 z-10 flex shrink-0 items-start gap-2 bg-card px-6 pt-5 pb-3 tall:sticky"
      >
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
        <div
          ref={foot}
          className="bottom-0 flex shrink-0 flex-wrap gap-3 border-line border-t bg-card px-6 py-4 tall:sticky"
        >
          {footer}
        </div>
      )}
    </section>
  )
}

const isInDialog = (node: Element | null) => node?.closest('dialog') != null

/** The office, or the editor, with its panel: beside it on a desk and under it on a phone. */
export function WithPanel({ panel, children }: { panel: ReactNode; children: ReactNode }) {
  return (
    <div className="grid h-full grid-rows-[minmax(12rem,45%)_minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_22.5rem] lg:grid-rows-[minmax(0,1fr)]">
      <div className="relative isolate min-w-0 overflow-hidden">{children}</div>
      {panel}
    </div>
  )
}
