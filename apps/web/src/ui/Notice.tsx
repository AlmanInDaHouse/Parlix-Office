import type { ReactNode } from 'react'
import { cx } from './cx.ts'
import { Icon } from './Icon.tsx'

const TONES = {
  /** Something worth knowing. */
  note: 'border-rule border-l-[3px] pl-4',
  /** What was asked for is done. It does not congratulate anybody. */
  done: 'border-mat border-l-[3px] pl-4',
  /** Somebody has to do something about it. The red pencil is only for this. */
  problem: 'cloud bg-card p-4',
}

export interface NoticeProps {
  tone?: keyof typeof TONES
  title?: string
  children?: ReactNode
  /** What to do about it: a button or a link. */
  action?: ReactNode
  /** It has just happened: a screen reader says it, wherever the person is. */
  isNews?: boolean
  className?: string
}

export function Notice({
  tone = 'note',
  title,
  children,
  action,
  isNews = false,
  className,
}: NoticeProps) {
  return (
    <div
      role={isNews ? (tone === 'problem' ? 'alert' : 'status') : undefined}
      className={cx('relative', TONES[tone], className)}
    >
      <div className="flex gap-2">
        {tone === 'done' && <Icon name="check" className="mt-px text-mat" />}
        <div className="min-w-0">
          {title && (
            <p className={cx('font-[620]', tone === 'problem' && 'text-pencil')}>{title}</p>
          )}
          {children != null && <div>{children}</div>}
        </div>
      </div>
      {action && <div className="mt-3 flex flex-wrap gap-3">{action}</div>}
    </div>
  )
}
