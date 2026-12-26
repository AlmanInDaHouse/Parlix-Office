import { OfficeScene, type OfficeSceneProps, sceneProbe } from '@office/scene'
import { useSyncExternalStore } from 'react'

// Three.js weighs more than the rest of the app together. Always import this file with `lazy()`.

// Only while developing and in the end-to-end tests; the production build drops it.
if (import.meta.env.DEV) Object.assign(window, { officeSceneProbe: sceneProbe })

const QUERY = '(prefers-reduced-motion: reduce)'
function subscribe(onChange: () => void) {
  const media = window.matchMedia(QUERY)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

export default function OfficeCanvas(props: Omit<OfficeSceneProps, 'reducedMotion'>) {
  const reducedMotion = useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches)
  return <OfficeScene {...props} reducedMotion={reducedMotion} />
}
