import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import type { WorldBounds } from '../geometry/world.ts'
import { SkyVolume } from './SkyVolume.ts'
import type { OfficeLight } from './shading.ts'
import { useRestores } from './useRestores.ts'

/** Bakes the ambient occlusion again whenever something that stands still changes. */
export function Occlusion({
  light,
  bounds,
  tableY,
  version,
}: {
  light: OfficeLight
  bounds: WorldBounds
  tableY: number
  /** Any value that changes with the walls or the furniture. */
  version: unknown
}) {
  const scene = useThree((state) => state.scene)
  const renderer = useThree((state) => state.gl)
  const invalidate = useThree((state) => state.invalidate)
  const volume = useMemo(() => new SkyVolume(light), [light])
  const restores = useRestores()
  const isStale = useRef(true)
  useEffect(() => () => volume.dispose(), [volume])

  // `version` and `restores` are not used inside: they are the reasons to bake again.
  useEffect(() => {
    isStale.current = true
    invalidate()
  }, [volume, bounds, tableY, version, restores, invalidate])

  useFrame(() => {
    if (!isStale.current) return
    isStale.current = false
    volume.bake(renderer, scene, bounds, tableY)
  })
  return null
}
