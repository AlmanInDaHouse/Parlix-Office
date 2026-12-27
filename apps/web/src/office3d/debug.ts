import { sceneProbe, sceneStats } from '@office/scene'

// Only while developing and in the end-to-end tests; the production build drops it.
if (import.meta.env.DEV) {
  Object.assign(window, { officeSceneProbe: sceneProbe, officeSceneStats: sceneStats })
}
