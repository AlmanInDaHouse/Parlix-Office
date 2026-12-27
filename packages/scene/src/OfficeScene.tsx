import type { Floor } from '@office/contracts'
import { Canvas } from '@react-three/fiber'
import { Suspense, useEffect, useMemo, useState } from 'react'
import { NeutralToneMapping } from 'three'
import { CameraRig } from './camera/CameraRig.tsx'
import { Crowd } from './figures/Crowd.ts'
import { Figures } from './figures/Figures.tsx'
import { footprintOf } from './geometry/footprint.ts'
import { worldBounds } from './geometry/world.ts'
import { daylightAt } from './light/daylight.ts'
import { Lamplight } from './light/Lamplight.tsx'
import { Occlusion } from './light/Occlusion.tsx'
import { Sunlight } from './light/Sunlight.tsx'
import { createOfficeLight } from './light/shading.ts'
import { createMaterials, disposeMaterials } from './materials/materials.ts'
import { useTextures } from './materials/textures.ts'
import { Furniture } from './pieces/Furniture.tsx'
import { Shell, SLAB, TO_CAMERA } from './shell/Shell.tsx'
import { Table } from './shell/Table.tsx'
import { Stage } from './stage.ts'
import type { OfficeSceneProps } from './types.ts'

const NOON = 12
/** The light changes in steps of three minutes: more than enough for a clock, and it is cheap. */
const STEP_HOURS = 0.05

/** People and agents are not furniture: `Figures` draws them, because they move. */
const isFigure = (piece: string) => piece.startsWith('avatar.')

/** Draws the office from data. It knows nothing about the network, and it never writes anything. */
export function OfficeScene(props: OfficeSceneProps) {
  const { plan, floorId, view = 'isometric', reducedMotion = false } = props
  const floor = plan.floors.find((candidate) => candidate.id === floorId) ?? plan.floors[0]
  const [stage] = useState(() => new Stage())
  const [crowd] = useState(() => new Crowd())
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
          <Model {...props} floor={floor} stage={stage} crowd={crowd} />
        </Suspense>
      </Canvas>
    </div>
  )
}

function Model({
  floor,
  stage,
  crowd,
  agents,
  people,
  hour = NOON,
  theme = 'light',
  speed,
}: OfficeSceneProps & { floor: Floor; stage: Stage; crowd: Crowd }) {
  const { photos, textures } = useTextures()
  const light = useMemo(createOfficeLight, [])
  const materials = useMemo(() => createMaterials(light, textures), [light, textures])
  useEffect(() => () => disposeMaterials(materials), [materials])
  const now = useMemo(() => daylightAt(Math.round(hour / STEP_HOURS) * STEP_HOURS), [hour])
  const bounds = useMemo(() => worldBounds(floor), [floor])
  const footprints = useMemo(
    () =>
      floor.objects
        .filter((object) => !isFigure(object.piece))
        .map((object) => footprintOf(object, floor, TO_CAMERA)),
    [floor],
  )
  return (
    <>
      <CameraRig stage={stage} bounds={bounds} />
      <Sunlight stage={stage} now={now} bounds={bounds} />
      <Lamplight
        stage={stage}
        floor={floor}
        footprints={footprints}
        bounds={bounds}
        light={light}
        materials={materials}
        amount={now.lamps}
      />
      <Table bounds={bounds} y={-SLAB} theme={theme} light={light} />
      <Shell stage={stage} floor={floor} materials={materials} photos={photos} light={light} />
      <Furniture stage={stage} footprints={footprints} materials={materials} />
      <Figures
        stage={stage}
        crowd={crowd}
        floor={floor}
        agents={agents}
        people={people}
        light={light}
        speed={speed}
      />
      <Occlusion light={light} bounds={bounds} tableY={-SLAB} version={floor} />
    </>
  )
}
