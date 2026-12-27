import type { Floor, FloorFinish } from '@office/contracts'
import { useEffect, useMemo } from 'react'
import { MeshStandardMaterial } from 'three'
import { STATIC_LAYER } from '../light/SkyVolume.ts'
import { litBy, type OfficeLight } from '../light/shading.ts'
import { finishOf } from '../materials/finishes.ts'
import type { Materials } from '../materials/materials.ts'
import type { Photos } from '../materials/textures.ts'
import type { Stage } from '../stage.ts'
import { buildShell, buildSlab } from './buildShell.ts'

/** Thickness of the board under the building, and how much it stands out around the walls. */
export const SLAB = 0.24
const LEDGE = 0.16

/** The camera of the isometric view looks from the south-east: the walls on that side are lowered. */
export const TO_CAMERA = { x: 1, z: 1 }

interface Props {
  stage: Stage
  floor: Floor
  materials: Materials
  photos: Photos
  light: OfficeLight
}

export function Shell({ stage, floor, materials, photos, light }: Props) {
  const shell = useMemo(() => buildShell(floor, TO_CAMERA), [floor])
  const slab = useMemo(() => buildSlab(floor, SLAB, LEDGE), [floor])
  useEffect(
    () => () => {
      for (const { geometry } of [...shell.floors, ...shell.solid]) geometry.dispose()
      shell.glass?.dispose()
      shell.swings?.dispose()
      slab?.dispose()
    },
    [shell, slab],
  )

  const finishes = shell.floors.map(({ finish }) => finish).join()
  const floorMaterials = useMemo(
    () =>
      new Map(
        (finishes ? finishes.split(',') : []).map((name) => {
          const { map, roughness } = finishOf(name as FloorFinish, photos)
          return [name, litBy(light, new MeshStandardMaterial({ map, roughness }))]
        }),
      ),
    [finishes, photos, light],
  )
  useEffect(
    () => () => {
      for (const material of floorMaterials.values()) {
        material.map?.dispose()
        material.dispose()
      }
    },
    [floorMaterials],
  )
  // Another shell casts another shadow.
  useEffect(() => stage.castShadows(), [stage, shell])

  return (
    <>
      {slab && (
        <mesh
          geometry={slab}
          material={materials.maple}
          position-y={-0.003}
          layers-mask={VISIBLE_AND_STATIC}
          castShadow
          receiveShadow
        />
      )}
      {shell.floors.map(({ finish, geometry }) => (
        <mesh
          key={finish}
          geometry={geometry}
          material={floorMaterials.get(finish)}
          receiveShadow
        />
      ))}
      {shell.solid.map(({ material, geometry }) => (
        <mesh
          key={material}
          geometry={geometry}
          material={materials[material]}
          layers-mask={VISIBLE_AND_STATIC}
          castShadow
          receiveShadow
        />
      ))}
      {shell.swings && (
        <mesh geometry={shell.swings}>
          <meshBasicMaterial color="#2c332f" transparent opacity={0.42} depthWrite={false} />
        </mesh>
      )}
      {shell.glass && <mesh geometry={shell.glass} material={materials.glass} renderOrder={5} />}
    </>
  )
}

/** Layer 0 is what the camera sees; the other one, what covers the sky (see SkyVolume). */
export const VISIBLE_AND_STATIC = 1 | (1 << STATIC_LAYER)
