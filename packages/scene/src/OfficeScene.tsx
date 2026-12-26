import type { Floor } from '@office/contracts'
import { Canvas } from '@react-three/fiber'
import { Suspense, useEffect, useMemo, useState } from 'react'
import { NeutralToneMapping } from 'three'
import { CameraRig } from './camera/CameraRig.tsx'
import { worldBounds } from './geometry/world.ts'
import { Occlusion } from './light/Occlusion.tsx'
import { Sunlight } from './light/Sunlight.tsx'
import { createOfficeLight } from './light/shading.ts'
import { createMaterials, disposeMaterials } from './materials/materials.ts'
import { useTextures } from './materials/textures.ts'
import { Shell, SLAB } from './shell/Shell.tsx'
import { Table } from './shell/Table.tsx'
import { Stage } from './stage.ts'
import type { OfficeSceneProps } from './types.ts'

const NOON = 12

/** Draws the office from data. It knows nothing about the network, and it never writes anything. */
export function OfficeScene(props: OfficeSceneProps) {
  const { plan, floorId, view = 'isometric', reducedMotion = false } = props
  const floor = plan.floors.find((candidate) => candidate.id === floorId) ?? plan.floors[0]
  const [stage] = useState(() => new Stage())
  stage.still = reducedMotion
  useEffect(() => stage.look(view), [stage, view])
  if (!floor) return null

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <Canvas
        orthographic
        frameloop="demand"
        shadows="percentage"
        dpr={[1, 2]}
        gl={{ antialias: true, toneMapping: NeutralToneMapping, toneMappingExposure: 1 }}
        aria-hidden
      >
        <Suspense>
          <Model {...props} floor={floor} stage={stage} />
        </Suspense>
      </Canvas>
    </div>
  )
}

function Model({
  floor,
  stage,
  hour = NOON,
  theme = 'light',
}: OfficeSceneProps & { floor: Floor; stage: Stage }) {
  const { photos, textures } = useTextures()
  const light = useMemo(createOfficeLight, [])
  const materials = useMemo(() => createMaterials(light, textures), [light, textures])
  useEffect(() => () => disposeMaterials(materials), [materials])
  const bounds = useMemo(() => worldBounds(floor), [floor])
  return (
    <>
      <CameraRig stage={stage} bounds={bounds} />
      <Sunlight stage={stage} hour={hour} bounds={bounds} light={light} />
      <Table bounds={bounds} y={-SLAB} theme={theme} light={light} />
      <Shell stage={stage} floor={floor} materials={materials} photos={photos} light={light} />
      <Occlusion light={light} bounds={bounds} tableY={-SLAB} version={floor} />
    </>
  )
}
