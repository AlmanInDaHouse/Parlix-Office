import type { StatusLook } from '@office/scene/status'
import { cx } from './cx.ts'

export interface StatusMarkProps extends Pick<StatusLook, 'label' | 'icon' | 'light' | 'dark'> {
  /** It waits for somebody: a stroke of the red pencil in the margin. */
  waits?: boolean
  className?: string | undefined
}

/** How something is: a drawing, words and a colour, never the colour alone. */
export function StatusMark({ label, icon, light, dark, waits, className }: StatusMarkProps) {
  return (
    <span
      data-waits={waits || undefined}
      className={cx(
        'lettering-label inline-flex items-start gap-1.5 align-top',
        // A stroke in the margin, as on a plan: what it says stays in line with all the others.
        'data-waits:before:-ml-[9px] data-waits:before:self-stretch data-waits:before:border-pencil data-waits:before:border-l-3',
        className,
      )}
      style={{ color: `light-dark(${light}, ${dark})` }}
    >
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        // In the middle of the first line, whatever the size of the letters.
        className="mt-[calc((1lh-1.125rem)/2)] size-4.5 shrink-0 fill-current"
      >
        <path d={icon} fillRule="evenodd" />
      </svg>
      {label}
    </span>
  )
}
