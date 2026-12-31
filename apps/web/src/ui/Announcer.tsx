import { useState } from 'react'
import { create } from 'zustand'

/** Long enough for a screen reader to take it, and gone before somebody finds it there, already old. */
const STAYS_MS = 5000
let next = 0
const useSaid = create<{ id: number; text: string }[]>(() => [])

/** Says it to whoever uses a screen reader, when it finishes what it is reading. */
export function announce(text: string) {
  const id = next++
  useSaid.setState((before) => [...before, { id, text }], true)
  setTimeout(() => useSaid.setState((all) => all.filter((said) => said.id !== id), true), STAYS_MS)
}

/**
 * Where it is said. The page has a single one, around everything. A dialog brings its own, because
 * nothing outside of it can be heard; it starts empty, as what is already there when it comes is not
 * read.
 */
export function Announcer() {
  const [from] = useState(() => next)
  const said = useSaid()
  return (
    <div aria-live="polite" className="sr-only">
      {said.map(({ id, text }) => id >= from && <p key={id}>{text}</p>)}
    </div>
  )
}
