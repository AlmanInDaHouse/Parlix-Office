import { OfficeScene, type OfficeSceneProps } from '@office/scene'
import { type ReactNode, useCallback, useState } from 'react'
import { useLive } from '../live/store.ts'
import './debug.ts'
import { useHour, useReducedMotion, useTheme } from './surroundings.ts'

// Three.js weighs more than the rest of the app together. Always import this file with `lazy()`.

interface OfficeCanvasProps extends Omit<OfficeSceneProps, 'reducedMotion' | 'onReady'> {
  /** What is seen until the office is drawn. The same as in `Suspense`: for a person it is one wait. */
  loading?: ReactNode
}

/** The office of this moment: who is in it comes from the live snapshot unless the page says else. */
export default function OfficeCanvas({ loading, ...props }: OfficeCanvasProps) {
  const [isReady, setIsReady] = useState(false)
  const ready = useCallback(() => setIsReady(true), [])
  const snapshot = useLive((state) => state.snapshot)
  const [hour, theme, reducedMotion] = [useHour(), useTheme(), useReducedMotion()]
  return (
    <div className="relative h-full">
      <OfficeScene
        people={snapshot?.people}
        departments={snapshot?.departments}
        devices={snapshot?.devices}
        hour={hour}
        theme={theme}
        {...props}
        reducedMotion={reducedMotion}
        onReady={ready}
      />
      {!isReady && <div className="absolute inset-0">{loading}</div>}
    </div>
  )
}
