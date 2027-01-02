import type { ReactNode } from 'react'
import { useSession } from '../frame/session.ts'
import { cx } from '../ui/index.ts'

/** Hatched like everything that is not real, for as long as no model is thinking anything. */
export function Simulated({ children, className }: { children?: ReactNode; className?: string }) {
  if (useSession().models !== 'simulated') return null
  return (
    <div className={cx('grid grid-cols-[0.75rem_minmax(0,1fr)] gap-4', className)}>
      <div aria-hidden="true" className="hatch border border-line" />
      <p className="text-sm text-soft">
        Contesta un modelo simulado: sigue un guion para enseñar cómo funciona la oficina, y no
        cuesta nada. {children}
      </p>
    </div>
  )
}
