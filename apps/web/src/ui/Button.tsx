import { type ComponentProps, useState } from 'react'
import { cx } from './cx.ts'
import { Icon, type IconName } from './Icon.tsx'

const KINDS = {
  /** What the screen is for. One, at most. */
  primary: 'border border-mat bg-mat text-on-mat hover:bg-mat-deep',
  secondary: 'border border-rule bg-card hover:border-mat hover:text-mat',
  /** What has to be there without asking to be looked at. */
  quiet: 'text-mat hover:underline',
}
export type ButtonKind = keyof typeof KINDS

/** For a link that weighs as much as a button: `<Link className={buttonLook('primary')} …>`. */
export const buttonLook = (kind: ButtonKind = 'secondary', isSmall = false) =>
  cx(
    'inline-flex items-center justify-center gap-2 rounded-sheet text-center font-[560] underline-offset-4 transition-colors duration-150',
    isSmall ? 'min-h-8 py-1 text-sm pointer-coarse:min-h-control' : 'min-h-control py-2',
    // Without an edge, much space around it would look like a mistake when it starts a line.
    kind === 'quiet' ? 'px-2' : isSmall ? 'px-3' : 'px-4',
    KINDS[kind],
    'disabled:border disabled:border-rule disabled:border-dashed disabled:bg-transparent disabled:text-soft disabled:no-underline',
    'aria-disabled:cursor-progress',
  )

export interface ButtonProps extends Omit<ComponentProps<'button'>, 'type'> {
  kind?: ButtonKind
  isSmall?: boolean
  /** `submit` sends the form it is in. If it is not said, it never does. */
  type?: 'button' | 'submit'
  /**
   * What it is doing, while it does it: «Guardando…». It is not switched off, because then whoever
   * uses the keyboard would lose their place: it only ignores more presses.
   */
  busy?: string | false | null
}

export function Button({
  kind,
  isSmall,
  type = 'button',
  busy,
  className,
  onClick,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      aria-disabled={busy ? true : undefined}
      className={cx(buttonLook(kind, isSmall), className)}
      onClick={(event) => (busy ? event.preventDefault() : onClick?.(event))}
    >
      {busy || children}
    </button>
  )
}

/** With these it knows when to show its name. */
type NameEvent = 'onPointerEnter' | 'onPointerLeave' | 'onFocus' | 'onBlur'

export interface IconButtonProps
  extends Omit<ComponentProps<'button'>, 'type' | 'children' | NameEvent> {
  /** Its name. It is read aloud, and it shows up on reaching it with the mouse or the keyboard. */
  label: string
  icon: IconName
  /** For what stays on, like a tool. Without it, it is a button that does something and that is all. */
  isPressed?: boolean
}

export function IconButton({ label, icon, isPressed, className, ...rest }: IconButtonProps) {
  const [isNamed, setNamed] = useState(false)
  return (
    <button
      {...rest}
      type="button"
      aria-label={label}
      aria-pressed={isPressed}
      className={cx(
        'named-drawing relative inline-flex size-control shrink-0 items-center justify-center rounded-sheet transition-colors duration-150 hover:bg-board aria-pressed:bg-mat aria-pressed:text-on-mat disabled:text-rule disabled:hover:bg-transparent',
        className,
      )}
      onPointerEnter={(event) => setNamed(event.pointerType === 'mouse')}
      onPointerLeave={() => setNamed(false)}
      onFocus={(event) => setNamed(event.currentTarget.matches(':focus-visible'))}
      onBlur={() => setNamed(false)}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setNamed(false)
        rest.onKeyDown?.(event)
      }}
    >
      <Icon name={icon} />
      {isNamed && (
        <span
          aria-hidden="true"
          className="name-tag lettering-label pointer-events-none z-20 whitespace-nowrap rounded-sheet border border-transparent bg-ink px-2 py-0.75 text-card text-sm"
        >
          {label}
        </span>
      )}
    </button>
  )
}

/** The one of dialogs and panels, so that all of them say the same. */
export function CloseButton({ onClick, className }: { onClick: () => void; className?: string }) {
  return <IconButton label="Cerrar" icon="close" onClick={onClick} className={className} />
}
