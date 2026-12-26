import { useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { Color, type DirectionalLight, Object3D } from 'three'
import type { WorldBounds } from '../geometry/world.ts'
import type { Stage } from '../stage.ts'
import { daylightAt } from './daylight.ts'
import { SkyDome, towards } from './SkyDome.ts'
import { type OfficeLight, SUN_DEPTH_METERS } from './shading.ts'

const SHADOW_PIXELS = 2048
/** The light changes in steps of three minutes: more than enough for a clock, and it is cheap. */
const STEP_HOURS = 0.05

export function Sunlight({
  stage,
  hour,
  bounds,
  light,
}: {
  stage: Stage
  hour: number
  bounds: WorldBounds
  light: OfficeLight
}) {
  const renderer = useThree((state) => state.gl)
  const scene = useThree((state) => state.scene)
  const sun = useRef<DirectionalLight>(null)
  const target = useMemo(() => new Object3D(), [])
  const now = useMemo(() => daylightAt(Math.round(hour / STEP_HOURS) * STEP_HOURS), [hour])
  const dome = useMemo(() => new SkyDome(renderer), [renderer])
  useEffect(() => () => dome.dispose(), [dome])

  useLayoutEffect(() => {
    scene.environment = dome.paint(now)
    scene.environmentIntensity = now.sky.intensity
    light.uniforms.officeLampsAmount.value = now.lamps
    stage.castShadows()
    return () => {
      scene.environment = null
    }
  }, [stage, scene, dome, now, light])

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
