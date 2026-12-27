import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect } from 'react'
import type { OrthographicCamera } from 'three'
import type { WorldBounds } from '../geometry/world.ts'
import { towards } from '../light/SkyDome.ts'
import { type Stage, sceneStats } from '../stage.ts'

const DISTANCE = 80

/** Copies the rig to the camera of Three, and keeps the clock that everything else moves by. */
export function CameraRig({ stage, bounds }: { stage: Stage; bounds: WorldBounds }) {
  const camera = useThree((state) => state.camera) as OrthographicCamera
  const renderer = useThree((state) => state.gl)
  const invalidate = useThree((state) => state.invalidate)
  const { width, height } = useThree((state) => state.size)

  useLayoutEffect(() => {
    // Shadows are drawn again only when someone says that something has moved.
    renderer.shadowMap.autoUpdate = false
    stage.wake = invalidate
    stage.castShadows = () => {
      renderer.shadowMap.needsUpdate = true
      invalidate()
    }
    stage.castShadows()
  }, [stage, renderer, invalidate])
  useLayoutEffect(() => stage.resize({ width, height }, bounds), [stage, width, height, bounds])

  // Before everything else in the frame (-1): the others need to know how much time has passed.
  useFrame((_state, delta) => {
    stage.tick(delta)
    const { x, z, zoom, azimuth, elevation } = stage.rig.pose
    const [dx, dy, dz] = towards({ azimuth, elevation })
    camera.position.set(x + dx * DISTANCE, dy * DISTANCE, z + dz * DISTANCE)
    // Written out instead of `lookAt`, which does not know where up is when it looks straight down.
    camera.up.set(
      -Math.sin(azimuth) * Math.sin(elevation),
      Math.cos(elevation),
      -Math.cos(azimuth) * Math.sin(elevation),
    )
    camera.lookAt(x, 0, z)
    if (camera.zoom !== zoom || camera.far !== DISTANCE * 2) {
      camera.zoom = zoom
      camera.near = 1
      camera.far = DISTANCE * 2
      camera.updateProjectionMatrix()
    }
    camera.updateMatrixWorld()
  }, -1)

  useEffect(() => {
    // Counted after drawing, whatever asked for the frame.
    const { render } = renderer
    renderer.render = (...args) => {
      render.apply(renderer, args)
      if (args[1] !== camera) return
      sceneStats.frames++
      sceneStats.calls = renderer.info.render.calls
      sceneStats.triangles = renderer.info.render.triangles
    }
    return () => {
      renderer.render = render
    }
  }, [renderer, camera])
  return null
}
