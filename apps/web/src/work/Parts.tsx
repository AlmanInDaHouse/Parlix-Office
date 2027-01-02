import { type ReactNode, useId } from 'react'
import { cx } from '../ui/index.ts'

/** A part of a task or of a document, with its title over a line, as on a plan. */
export function Section({
  title,
  titleId,
  level,
  children,
  className,
}: {
  title: string
  /** When something inside goes by the same name. */
  titleId?: string
  level: 2 | 3
  children: ReactNode
  className?: string
}) {
  const own = useId()
  const id = titleId ?? own
  const Title = `h${level}` as const
  return (
    <section aria-labelledby={id} className={className}>
      <Title id={id} className={cx('lettering-title', level === 2 && 'text-lg')}>
        {title}
      </Title>
      <div className="mt-2 border-ink border-t-[1.5px] pt-4">{children}</div>
    </section>
  )
}
