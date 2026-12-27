import { type ReactNode, useEffect } from 'react'
import { Brand } from './Brand.tsx'

export interface StandaloneProps {
  title?: string
  text?: ReactNode
  /** What can be done about it, or what is missing. */
  children?: ReactNode
}

/** For what is shown before being in a company, or when there is no page to show. */
export function Standalone({ title, text, children }: StandaloneProps) {
  useEffect(() => {
    document.title = title ? `${title} · Parlix Office` : 'Parlix Office'
  }, [title])
  return (
    <main className="mx-auto min-h-dvh max-w-xl px-6 py-10 lg:pt-[18vh]">
      <Brand />
      <div className="mt-8">
        {title && <h1 className="lettering-title text-4xl">{title}</h1>}
        {text && <p className="mt-4 text-lg text-soft">{text}</p>}
        {children && <div className="mt-8 space-y-8">{children}</div>}
      </div>
    </main>
  )
}
