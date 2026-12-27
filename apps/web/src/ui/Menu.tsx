import { type ComponentProps, type KeyboardEvent, type ReactNode, useId, useRef } from 'react'
import { type ButtonKind, buttonLook } from './Button.tsx'
import { cx } from './cx.ts'
import { Icon, type IconName } from './Icon.tsx'

export interface MenuProps {
  /** What it has inside: «Más acciones de la cocina», or the name of whoever has signed in. */
  label: string
  /** What it is called, for whoever hears it, when what is seen is not enough: «Cuenta de Marta». */
  name?: string
  icon?: IconName
  /** Leaves only the drawing, always or where there is no room. The name is still read aloud. */
  hidesLabel?: 'always' | 'narrow'
  kind?: ButtonKind
  isSmall?: boolean
  children: ReactNode
  className?: string
}

/**
 * A button that opens a short list. It is a popover of the browser, so Escape and pressing outside
 * close it, and the keyboard goes back to the button. Besides `MenuItem`, anything short fits inside.
 */
export function Menu(props: MenuProps) {
  const { label, name, icon, hidesLabel, kind, isSmall, children, className } = props
  const id = useId()
  const anchor = `--menu-${id}`
  const popover = useRef<HTMLDivElement>(null)
  const hidden = hidesLabel && { always: 'sr-only', narrow: 'max-lg:sr-only' }[hidesLabel]
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: nobody presses it, it only watches who leaves
    <div
      className={className}
      // Going on with Tab leaves it behind, and it would be on top of what comes next.
      onBlur={({ relatedTarget, currentTarget }) => {
        if (relatedTarget && !currentTarget.contains(relatedTarget)) popover.current?.hidePopover()
      }}
    >
      <button
        type="button"
        aria-label={name}
        popoverTarget={id}
        style={{ anchorName: anchor }}
        className={buttonLook(kind, isSmall)}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown') return
          event.preventDefault()
          popover.current?.showPopover()
          itemsOf(popover.current)[0]?.focus()
        }}
      >
        {icon && <Icon name={icon} />}
        <span className={cx(hidden)}>{label}</span>
        {hidesLabel !== 'always' && <Icon name="down" className={cx('size-4', hidden)} />}
      </button>
      <div
        ref={popover}
        id={id}
        popover="auto"
        style={{ positionAnchor: anchor }}
        className="menu w-max min-w-[min(13rem,calc(100vw-2rem))] max-w-[min(22rem,calc(100vw-2rem))] rounded-sheet border border-line bg-card py-2 text-ink shadow-float"
      >
        {children}
      </div>
    </div>
  )
}

const itemsOf = (menu: Element | null) => [
  ...(menu?.querySelectorAll<HTMLElement>('[data-item]:not(:disabled)') ?? []),
]

/** Up and down, and around when they come to an end. */
function move(event: KeyboardEvent<HTMLButtonElement>) {
  const items = itemsOf(event.currentTarget.closest('[popover]'))
  const at = items.indexOf(event.currentTarget)
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key]
  if (to === undefined) return
  event.preventDefault()
  items.at(to % items.length)?.focus()
}

export interface MenuItemProps extends Omit<ComponentProps<'button'>, 'type' | 'onKeyDown'> {}

export function MenuItem({ className, onClick, ...rest }: MenuItemProps) {
  return (
    <button
      {...rest}
      type="button"
      data-item
      className={cx(
        '-outline-offset-2 block min-h-control w-full px-4 py-2 text-left hover:bg-board disabled:text-soft disabled:hover:bg-transparent',
        className,
      )}
      onKeyDown={move}
      onClick={(event) => {
        // First it closes: if this opens a dialog, on leaving it the keyboard goes back to the button.
        event.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover()
        onClick?.(event)
      }}
    />
  )
}
