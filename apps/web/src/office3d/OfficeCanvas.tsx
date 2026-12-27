import { OfficeScene, type OfficeSceneProps } from '@office/scene'
import { useLive } from '../live/store.ts'
import './debug.ts'
import { useHour, useReducedMotion, useTheme } from './surroundings.ts'

// Three.js weighs more than the rest of the app together. Always import this file with `lazy()`.

/** The office of this moment: who is in it comes from the live snapshot unless the page says else. */
export default function OfficeCanvas(props: Omit<OfficeSceneProps, 'reducedMotion'>) {
  const snapshot = useLive((state) => state.snapshot)
  const [hour, theme, reducedMotion] = [useHour(), useTheme(), useReducedMotion()]
  return (
    <OfficeScene
      people={snapshot?.people}
      departments={snapshot?.departments}
      devices={snapshot?.devices}
      hour={hour}
      theme={theme}
      {...props}
      reducedMotion={reducedMotion}
    />
  )
}
