import { useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { Color, type DirectionalLight, Object3D } from 'three'
import type { WorldBounds } from '../geometry/world.ts'
import type { Stage } from '../stage.ts'
import type { Daylight } from './daylight.ts'
import { SkyDome, towards } from './SkyDome.ts'
import { SUN_DEPTH_METERS } from './shading.ts'
import { useRestores } from './useRestores.ts'

const SHADOW_PIXELS = 2048

/** The sun or the moon, and the sky that everything else gets its light from. */
export function Sunlight({
  stage,
  now,
  bounds,
}: {
  stage: Stage
  now: Daylight
  bounds: WorldBounds
}) {
  const renderer = useThree((state) => state.gl)
  const scene = useThree((state) => state.scene)
  const sun = useRef<DirectionalLight>(null)
  const target = useMemo(() => new Object3D(), [])
  const dome = useMemo(() => new SkyDome(renderer), [renderer])
  const restores = useRestores()
  useEffect(() => () => dome.dispose(), [dome])

  // `restores` is not used inside: it is a reason to paint the sky again, and the shadows with it.
  useLayoutEffect(() => {
    scene.environment = dome.paint(now)
    scene.environmentIntensity = now.sky.intensity
    stage.castShadows()
    return () => {
      scene.environment = null
    }
  }, [stage, scene, dome, now, restores])

  // A square that holds the building from any side, so that shadows do not change with the hour.
  const reach = Math.hypot(bounds.width, bounds.depth) / 2 + 2.5
  const [x, z] = bounds.center
  const [dx, dy, dz] = towards(now.key)
  const far = SUN_DEPTH_METERS / 2

  useLayoutEffect(() => {
    const camera = sun.current?.shadow.camera
    if (!camera) return
    camera.left = camera.bottom = -reach
    camera.right = camera.top = reach
    camera.near = 0
    camera.far = SUN_DEPTH_METERS
    camera.updateProjectionMatrix()
    stage.castShadows()
  }, [stage, reach])

  return (
    <>
      <primitive object={target} position={[x, 0, z]} />
      <directionalLight
        ref={sun}
        target={target}
        position={[x + dx * far, dy * far, z + dz * far]}
        color={new Color(...now.key.color)}
        intensity={now.key.intensity}
        castShadow
        shadow-mapSize={[SHADOW_PIXELS, SHADOW_PIXELS]}
        shadow-bias={-0.00012}
        shadow-normalBias={0.02}
        // The shader reads here how much of the shadow map one metre takes: see shading.ts.
        shadow-radius={1 / (2 * reach)}
      />
    </>
  )
}
