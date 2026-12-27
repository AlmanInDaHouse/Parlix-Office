import { cx } from './cx.ts'

/** Drawn with a pen, in a 24×24 box: straight ends and corners, like everything else in a plan. */
const ICONS = {
  check: 'm4.5 12.5 5 5L19.5 7',
  close: 'm6 6 12 12M18 6 6 18',
  copy: 'M8.5 8.5h11v11h-11zM15.5 8.5v-4h-11v11h4',
  delete: 'M4.5 6.5h15M9.5 6.5v-2.5h5v2.5M6.5 6.5l.75 13.5h9.5l.75-13.5M10.25 10v6.5M13.75 10v6.5',
  down: 'm6 9.5 6 6 6-6',
  minus: 'M5 12h14',
  more: 'M4 12h2.5M10.75 12h2.5M17.5 12H20',
  person: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM4.5 20.5c0-3.8 3.3-6 7.5-6s7.5 2.2 7.5 6',
  plus: 'M12 5v14M5 12h14',
  redo: 'm15 5 4.5 4.5L15 14M19.5 9.5H10a5.25 5.25 0 0 0 0 10.5h3.5',
  rotate: 'M19 12a7 7 0 1 1-2.5-5.35M17.5 2.5v4.5H13',
  search: 'M10.5 4.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12ZM15 15l5 5',
  undo: 'M9 5 4.5 9.5 9 14M4.5 9.5H14a5.25 5.25 0 0 1 0 10.5h-3.5',
} as const
export type IconName = keyof typeof ICONS

/** It is never alone: whoever does not see it reads the words next to it, or the name of its button. */
export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={cx('size-5 shrink-0 fill-none stroke-current stroke-[1.75]', className)}
    >
      <path d={ICONS[name]} />
    </svg>
  )
}
