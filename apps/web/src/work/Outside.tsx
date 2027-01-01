import type { ReactNode } from 'react'
import { cx } from '../ui/index.ts'

/**
 * Around what somebody from outside the company wrote. Broken lines, and it says so with words: whoever reads
 * it has to know that nobody of the company is saying it.
 */
export function Outside({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx('rounded-sheet border border-rule border-dashed p-4', className)}>
      <p className="lettering-label mb-2 text-sm text-soft">Escrito fuera de la empresa</p>
      {children}
    </div>
  )
}
