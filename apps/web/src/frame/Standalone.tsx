import { type ReactNode, useId } from 'react'
import { useArrival } from './arrival.ts'
import { Brand } from './Brand.tsx'

export interface StandaloneProps {
  title?: string
  text?: ReactNode
  /** What can be done about it, or what is missing. */
  children?: ReactNode
}

/** For what is shown before being in a company, or when there is no page to show. */
export function Standalone({ title, text, children }: StandaloneProps) {
  const id = useId()
  const heading = useArrival(title, title ? `${title} · Parlix Office` : 'Parlix Office')
  return (
    <main tabIndex={-1} className="mx-auto min-h-dvh max-w-xl px-6 py-10 outline-none lg:pt-[18vh]">
      <Brand />
      <div className="mt-8">
        {title && (
          <h1
            ref={heading}
            tabIndex={-1}
            // It is read with the title: whoever has lost the access has to know why at once.
            aria-describedby={text ? id : undefined}
            className="lettering-title text-4xl outline-none"
          >
            {title}
          </h1>
        )}
        {text && (
          <p id={id} className="mt-4 text-lg text-soft">
            {text}
          </p>
        )}
        {children && <div className="mt-8 space-y-8">{children}</div>}
      </div>
    </main>
  )
}
