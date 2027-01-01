import { type ReactNode, useEffect, useEffectEvent, useId, useLayoutEffect, useRef } from 'react'
import { CloseButton } from './Button.tsx'
import { cx } from './cx.ts'
import { useWriting } from './Dialog.tsx'
import { isAdrift, isEscapeFor, isKeyboardInUse, OPENED } from './keyboard.ts'

export interface SidePanelProps {
  title: string
  /** What kind of thing it is about: «Agente», «Sala». */
  kind?: string
  /** Without it, the panel is always there. With it, Escape closes it too, from anywhere on the page. */
  onClose?: () => void
  /** See `useWriting`. */
  isUnsaved?: boolean
  /** What is always in sight at the bottom: the button that the panel is for. */
  footer?: ReactNode
  children: ReactNode
}

/**
 * A sheet next to the office. Unlike a dialog, everything else can still be used. Give it a `key`
 * with what it is about: then to open another thing is to open another panel, and it starts again.
 *
 * The keyboard goes into it if that is how it was opened: pressing something in the office with the
 * mouse moves nobody. On closing, `keepKeyboard` takes it back to where it came from.
 */
export function SidePanel({ title, kind, onClose, isUnsaved, footer, children }: SidePanelProps) {
  const id = useId()
  const panel = useRef<HTMLElement>(null)
  const top = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const foot = useRef<HTMLDivElement>(null)
  const canClose = Boolean(onClose)
  const { leave, hear, question } = useWriting(() => onClose?.(), isUnsaved)

  useLayoutEffect(() => {
    const now = document.activeElement
    // A field inside may have asked for it. And whoever has just come to a page that opens with its
    // panel wants to know first which page it is: its title has it.
    if (!canClose || panel.current?.contains(now) || now?.matches('h1')) return
    if (isKeyboardInUse() || isAdrift()) heading.current?.focus()
  }, [canClose])

  const hearKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
    const { current: node } = panel
    // What is open on top goes first, a dialog or a menu, and that is up to them.
    const isUnder = [...document.querySelectorAll(':modal, :popover-open')].some(
      (other) => !other.contains(node),
    )
    if (!node || isUnder || !isEscapeFor(node, event.target as Element)) return
    event.preventDefault()
    leave()
  })
  useEffect(() => {
    if (!canClose) return
    document.addEventListener('keydown', hearKey)
    return () => document.removeEventListener('keydown', hearKey)
  }, [canClose])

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
      // One that closes is never the same as one that is always there, although it takes its place.
      key={String(canClose)}
      {...(canClose && OPENED)}
      {...hear}
      ref={panel}
      aria-labelledby={id}
      // All of it scrolls, and not only what is under the title: the arrows work as soon as it opens.
      // Without a cross there may be nothing to press inside, and the keyboard has to get in anyway.
      tabIndex={canClose ? -1 : 0}
      className="-outline-offset-2 flex h-full flex-col overflow-y-auto border-line bg-card roomy:[scroll-padding-block:var(--above,0)_var(--below,0)] max-lg:border-t lg:border-l"
    >
      <header
        ref={top}
        className="top-0 z-10 flex shrink-0 items-start gap-2 bg-card px-6 pt-5 pb-3 roomy:sticky"
      >
        <div className="min-w-0 flex-1">
          {kind && <p className="lettering-label text-sm text-soft">{kind}</p>}
          <h2
            ref={heading}
            id={id}
            tabIndex={-1}
            className="lettering-title wrap-break-word text-lg outline-none"
          >
            {title}
          </h2>
        </div>
        {canClose && <CloseButton onClick={leave} className="-my-1.5 -mr-3" />}
      </header>
      <div className="flex-1 px-6 pb-6">{children}</div>
      {footer && (
        <div
          ref={foot}
          className="bottom-0 z-10 flex shrink-0 flex-wrap gap-3 border-line border-t bg-card px-6 py-4 roomy:sticky"
        >
          {footer}
        </div>
      )}
      {question}
    </section>
  )
}

/**
 * The office, the list or the editor, with its panel: beside it on a desk and under it on a phone.
 * Without a panel, all the room is for what there is.
 */
export function WithPanel({
  panel,
  covers = false,
  isWide = false,
  children,
}: {
  panel: ReactNode
  /** On a phone it goes on top. For a list: half of the screen is too little for either of them. */
  covers?: boolean
  /** For something to be read, and not only looked up: it gets almost half of the desk. */
  isWide?: boolean
  children: ReactNode
}) {
  const hasPanel = Boolean(panel)
  return (
    <div
      className={cx(
        'grid h-full grid-rows-[minmax(0,1fr)]',
        hasPanel &&
          (isWide
            ? 'lg:grid-cols-[minmax(0,1fr)_minmax(22.5rem,45%)]'
            : 'lg:grid-cols-[minmax(0,1fr)_22.5rem]'),
        hasPanel && !covers && 'max-lg:grid-rows-[minmax(12rem,45%)_minmax(0,1fr)]',
      )}
    >
      <div
        className={cx(
          'relative isolate min-w-0 overflow-hidden',
          // It keeps its place and how far it had been scrolled, but nothing in it can be reached.
          hasPanel && covers && 'max-lg:invisible max-lg:[grid-area:1/1]',
        )}
      >
        {children}
      </div>
      {hasPanel && (
        // On top of what it covers: a chosen row goes on drawing its mark although nobody can see the row.
        <div className={cx('beside relative min-h-0', covers && 'max-lg:[grid-area:1/1]')}>
          {panel}
        </div>
      )}
    </div>
  )
}
