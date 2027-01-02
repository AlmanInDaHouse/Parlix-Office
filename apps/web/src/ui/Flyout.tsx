import { type ReactNode, useId, useRef, useState } from 'react'
import { buttonLook } from './Button.tsx'
import { cx } from './cx.ts'

export interface FlyoutProps {
  /** What the button says. It changes with what there is inside, and the panel goes on being the same one. */
  label: ReactNode
  /** What it is called, for whoever hears it, when what is seen is not enough. */
  name?: string
  /** The title of what opens, which does not change. */
  title: string
  /** Only while it is open: until then nobody has asked for it. */
  children: ReactNode
  /** How the button looks. Without it, as a quiet one. */
  look?: string
  className?: string
}

/**
 * A sheet that hangs from a button and is at hand on every page. It is a popover of the browser, as `Menu`: Escape
 * and pressing outside close it, and so does following a link that is inside, because it would be on top of where
 * it leads. What goes inside is more than a menu: lists, fields and buttons, and each one is reached with Tab.
 */
export function Flyout({ label, name, title, children, look, className }: FlyoutProps) {
  const id = useId()
  const anchor = `--flyout-${id}`
  const sheet = useRef<HTMLElement>(null)
  const [isOpen, setOpen] = useState(false)
  return (
    <div className={className}>
      <button
        type="button"
        aria-label={name}
        popoverTarget={id}
        style={{ anchorName: anchor }}
        className={look ?? buttonLook('quiet')}
      >
        {label}
      </button>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: a link that is pressed with the keyboard is a click too */}
      <section
        ref={sheet}
        id={id}
        popover="auto"
        aria-labelledby={`${id}-title`}
        style={{ positionAnchor: anchor }}
        // Before it is seen: it would open empty and then jump. And it is emptied once it is closed, not before: the
        // browser gives the keyboard back to the button only if it finds it still inside.
        onBeforeToggle={(event) => event.newState === 'open' && setOpen(true)}
        onToggle={(event) => event.newState === 'closed' && setOpen(false)}
        onClick={({ target, currentTarget }) => {
          const link = target instanceof Element && target.closest('a')
          // Not the ones of a question that has been opened from here.
          if (link && currentTarget.contains(link)) currentTarget.hidePopover()
        }}
        className={cx(
          'menu max-h-[min(40rem,calc(100dvh-6rem))] w-[min(26rem,calc(100vw-2rem))] overflow-y-auto',
          'rounded-sheet border border-line bg-card p-6 text-ink shadow-float',
          // On a phone it goes from side to side: it does not fit under its button, and would stick to one of them.
          'max-[30rem]:w-screen max-[30rem]:rounded-none max-[30rem]:border-x-0',
        )}
      >
        <h2 id={`${id}-title`} className="lettering-title text-lg">
          {title}
        </h2>
        {isOpen && children}
      </section>
    </div>
  )
}
