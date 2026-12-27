import { type ReactNode, useEffect, useState } from 'react'
import { type ApiCallError, isRefusal } from '../api/client.ts'
import { Button } from './Button.tsx'
import { cx } from './cx.ts'
import { Notice } from './Notice.tsx'

/** It waits this long before showing up: most of the time nobody sees it. */
const GRACE_MS = 300
/** What is on its way right now, and since when. */
const waits = new Set<{ since: number }>()

/**
 * Says what is on its way. When it comes and something else is needed (the plan, and then what draws
 * it), that is another message, but for a person it is still the same wait: it does not start again.
 */
export function Loading({ children, className }: { children: string; className?: string }) {
  const [wait] = useState(() => {
    const now = Date.now()
    const since = Math.min(now, ...[...waits].map((other) => other.since))
    return { since, delay: `${since + GRACE_MS - now}ms` }
  })
  useEffect(() => {
    waits.add(wait)
    return () => void waits.delete(wait)
  }, [wait])
  return (
    <div className={cx('appear', className)} style={{ animationDelay: wait.delay }}>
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
