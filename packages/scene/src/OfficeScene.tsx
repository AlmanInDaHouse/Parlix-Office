import { Canvas, useThree } from '@react-three/fiber'
import { useLayoutEffect } from 'react'
import type { OrthographicCamera } from 'three'
import { spotFor } from './geometry/places.ts'
import { type WorldBounds, worldBounds } from './geometry/world.ts'
import { AgentBox } from './parts/AgentBox.tsx'
import { Rooms } from './parts/Rooms.tsx'
import { Walls } from './parts/Walls.tsx'
import type { OfficeSceneProps } from './types.ts'

/**
 * Draws the office from data. It knows nothing about the network, and it never writes anything.
 *
 * PHASE 0: only `plan`, `floorId`, `agents` and `reducedMotion` do something. The rest of the props
 * arrive with docs/specs/001-escena.md.
 */
export function OfficeScene({ plan, floorId, agents, reducedMotion = false }: OfficeSceneProps) {
  const floor = plan.floors.find((candidate) => candidate.id === floorId) ?? plan.floors[0]
  if (!floor) return null
  const bounds = worldBounds(floor)
  return (
    <Canvas orthographic frameloop="demand" shadows="percentage" dpr={[1, 2]} aria-hidden>
      <IsometricCamera bounds={bounds} />
      <hemisphereLight args={['#ffffff', '#cfc6b8', 1.6]} />
      <directionalLight
        position={[bounds.center[0] - 9, 18, bounds.center[1] + 6]}
        target-position={[bounds.center[0], 0, bounds.center[1]]}
        intensity={2.2}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-20}
        shadow-camera-right={20}
        shadow-camera-top={20}
        shadow-camera-bottom={-20}
        shadow-bias={-0.0004}
      />
      <Rooms floor={floor} />
      <Walls floor={floor} />
      {agents.map((agent) => {
        const spot = spotFor(floor, agent.agentId, agent.place)
        return (
          spot && <AgentBox key={agent.agentId} agent={agent} spot={spot} jump={reducedMotion} />
        )
      })}
    </Canvas>
  )
}

const AZIMUTH = Math.PI / 4
const ELEVATION = (33 * Math.PI) / 180
const DISTANCE = 60

function IsometricCamera({ bounds }: { bounds: WorldBounds }) {
  const camera = useThree((state) => state.camera) as OrthographicCamera
  const size = useThree((state) => state.size)
  const invalidate = useThree((state) => state.invalidate)
  const [centerX, centerZ] = bounds.center

  useLayoutEffect(() => {
    camera.position.set(
      centerX + DISTANCE * Math.cos(ELEVATION) * Math.sin(AZIMUTH),
      DISTANCE * Math.sin(ELEVATION),
      centerZ + DISTANCE * Math.cos(ELEVATION) * Math.cos(AZIMUTH),
    )
    camera.lookAt(centerX, 0, centerZ)
    // What the floor measures on screen once turned 45 degrees and tilted.
    const across = (bounds.width + bounds.depth) * Math.SQRT1_2
    const upright = across * Math.sin(ELEVATION) + 2
    camera.zoom = Math.min(size.width / across, size.height / upright) * 0.94
    camera.near = 0.1
    camera.far = DISTANCE * 2
    camera.updateProjectionMatrix()
    invalidate()
  }, [camera, invalidate, size, bounds.width, bounds.depth, centerX, centerZ])
  return null
}
