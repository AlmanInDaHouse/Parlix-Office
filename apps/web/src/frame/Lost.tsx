import { useEffect, useState } from 'react'
import { time } from '../format.ts'
import { useLive } from '../live/store.ts'

/** Most cuts are over before this: talking about them would only move everything around. */
const GRACE_MS = 2000

/** Since when nobody knows if what is on screen is still true, or null if it is up to date. */
export function useLostAt() {
  const isLost = useLive((state) => state.connection === 'reconnecting')
  const [lostAt, setLostAt] = useState<number | null>(null)
  useEffect(() => {
    if (!isLost) return setLostAt(null)
    const now = Date.now()
    const timer = setTimeout(() => setLostAt(now), GRACE_MS)
    return () => clearTimeout(timer)
  }, [isLost])
  return lostAt
}

/** It is not read aloud when it comes up: the title block has already said that there is no connection. */
export function Lost({ at }: { at: number }) {
  const hasSomething = useLive((state) => state.snapshot !== null)
  return (
    <div className="grid grid-cols-[1rem_minmax(0,1fr)] border-line border-b bg-card [grid-area:warning]">
      <div aria-hidden="true" className="hatch" />
      <p className="px-4 py-2">
        <b className="font-[620]">Sin conexión desde las {time(at)}.</b>{' '}
        {hasSomething && 'Lo que ves puede haber cambiado. '}
        Se vuelve a intentar solo.
      </p>
    </div>
  )
}
