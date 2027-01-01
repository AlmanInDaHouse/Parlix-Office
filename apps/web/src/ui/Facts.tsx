import type { ReactNode } from 'react'
import { cx } from './cx.ts'

/** What is known of something, line by line, like the schedule of a plan. */
export function Facts({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cx('divide-y divide-line border-line border-y', className)}>{children}</dl>
}

export function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    // Side by side while they fit: with big letters, what it says goes under its name.
    <div className="flex flex-wrap gap-x-4 py-2.5">
      <dt className="lettering-label w-24 shrink-0 pt-px text-sm text-soft">{name}</dt>
      <dd className="wrap-break-word min-w-0 flex-[1_1_9rem]">{children}</dd>
    </div>
  )
}
