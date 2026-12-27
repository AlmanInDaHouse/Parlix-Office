import type { Floor } from '@office/contracts'
import { useEffect, useLayoutEffect, useMemo } from 'react'
import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat } from 'three'
import type { Footprint } from '../geometry/footprint.ts'
import type { WorldBounds } from '../geometry/world.ts'
import type { Materials } from '../materials/materials.ts'
import type { Stage } from '../stage.ts'
import { type LampMap, lampsOf, paintLamps } from './lamps.ts'
import type { OfficeLight } from './shading.ts'

/** How far out of the building the light of a window is still seen, on the mat. */
const OUTSIDE = 3
const SCREEN_BY_DAY = 0.62
const PILOT_BY_DAY = 1.4

/** Turns the electric light on: what lamps cast around them, and the glow of the lamps themselves. */
export function Lamplight({
  stage,
  floor,
  footprints,
  bounds,
  light,
  materials,
  amount,
}: {
  stage: Stage
  floor: Floor
  footprints: readonly Footprint[]
  bounds: WorldBounds
  light: OfficeLight
  materials: Materials
  /** From 0, by day, to 1. */
  amount: number
}) {
  const map = useMemo(
    () =>
      paintLamps(lampsOf(floor, footprints), floor, {
        minX: bounds.center[0] - bounds.width / 2 - OUTSIDE,
        minZ: bounds.center[1] - bounds.depth / 2 - OUTSIDE,
        width: bounds.width + 2 * OUTSIDE,
        depth: bounds.depth + 2 * OUTSIDE,
      }),
    [floor, footprints, bounds],
  )
  const texture = useMemo(() => toTexture(map), [map])
  useEffect(() => () => texture.dispose(), [texture])

  useLayoutEffect(() => {
    const { officeLamps, officeLampsMin, officeLampsSize } = light.uniforms
    officeLamps.value = texture
    officeLampsMin.value.set(map.minX, map.minZ)
    officeLampsSize.value.set(map.width, map.depth)
    stage.wake()
    return () => {
      officeLamps.value = null
    }
  }, [stage, light, texture, map])

  useLayoutEffect(() => {
    light.uniforms.officeLampsAmount.value = amount
    materials.lampshade.emissiveIntensity = amount * 1.25
    materials.screen.emissiveIntensity = SCREEN_BY_DAY + amount * 0.5
    materials.light.emissiveIntensity = PILOT_BY_DAY + amount * 2
    stage.wake()
  }, [stage, light, materials, amount])
  return null
}

/** Half precision is enough, and every card can blend it between texels. */
function toTexture({ light, columns, rows }: LampMap) {
  const texture = new DataTexture(
    Uint16Array.from(light, DataUtils.toHalfFloat),
    columns,
    rows,
    RGBAFormat,
    HalfFloatType,
  )
  texture.magFilter = LinearFilter
  texture.minFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}
