/**
 * Where each figure is right now, in metres. A canvas has no elements to look at, so the end-to-end
 * tests read this instead of guessing from pixels.
 */
export const sceneProbe = new Map<string, { x: number; z: number; moving: boolean }>()
