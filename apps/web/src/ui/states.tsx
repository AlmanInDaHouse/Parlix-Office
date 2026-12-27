import type { ReactNode } from 'react'
import { type ApiCallError, isRefusal } from '../api/client.ts'
import { Button } from './Button.tsx'
import { cx } from './cx.ts'
import { Notice } from './Notice.tsx'

/** Says what is on its way. It waits a moment before showing up: most of the time nobody sees it. */
export function Loading({ children, className }: { children: string; className?: string }) {
  return (
    <div className={cx('appear-late', className)}>
      <p className="text-soft">{children}</p>
      <div aria-hidden="true" className="scale-running mt-2 h-1.5 w-32 border border-soft" />
    </div>
  )
}

/** A question that got no answer. Its message comes from the server, already written to be read. */
export function Failure({
  error,
  onRetry,
  title = 'No se ha podido cargar',
  className,
}: {
  error: ApiCallError
  onRetry?: () => void
  title?: string
  className?: string
}) {
  return (
    <Notice
      tone="problem"
      isNews
      title={title}
      className={className}
      // To a no, the answer would be another no.
      action={onRetry && !isRefusal(error) && <Button onClick={onRetry}>Volver a intentar</Button>}
    >
      {error.message}
    </Notice>
  )
}

/** The only thing that goes in the middle: a place where there is nothing yet. */
export function Blank({
  title,
  children,
  action,
}: {
  title: string
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="mx-auto max-w-sm px-6 py-16 text-center">
      <h2 className="lettering-title text-lg">{title}</h2>
      {children != null && <p className="mt-2 text-balance text-soft">{children}</p>}
      {action && <div className="mt-6 flex justify-center">{action}</div>}
    </div>
  )
}

/** What is not built yet, hatched like the part of a plan that is left for another phase. */
export function Pending({ phase, children }: { phase: number; children?: ReactNode }) {
  return (
    <div className="grid grid-cols-[0.75rem_minmax(0,1fr)] gap-4">
      <div aria-hidden="true" className="hatch border border-line" />
      <div>
        <p className="font-[560]">Pendiente: llega en la fase {phase}</p>
        {children != null && <p className="text-soft">{children}</p>}
      </div>
    </div>
  )
}
