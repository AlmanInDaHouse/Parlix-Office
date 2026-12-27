import type { Floor } from '@office/contracts'
import type { AgentLive, PersonCard } from '@office/contracts/api'
import { useFrame } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { Matrix4 } from 'three'
import type { OfficeLight } from '../light/shading.ts'
import { sceneProbe } from '../probe.ts'
import type { Stage } from '../stage.ts'
import { Cast } from './Cast.ts'
import { type Crowd, poseNow } from './Crowd.ts'
import { createFigureMaterials } from './materials.ts'

const NOBODY: readonly PersonCard[] = []
const base = new Matrix4()

/** People and agents. React only brings the news: walking happens in `Crowd`, frame by frame. */
export function Figures({
  stage,
  crowd,
  floor,
  agents,
  people = NOBODY,
  light,
}: {
  stage: Stage
  crowd: Crowd
  floor: Floor
  agents: readonly AgentLive[]
  people?: readonly PersonCard[]
  light: OfficeLight
}) {
  const materials = useMemo(() => createFigureMaterials(light), [light])
  const cast = useMemo(() => new Cast(materials), [materials])
  const isStale = useRef(true)
  useEffect(
    () => () => {
      cast.dispose()
      for (const material of Object.values(materials)) material.dispose()
    },
    [cast, materials],
  )

  useLayoutEffect(() => {
    crowd.still = stage.still
    crowd.setFloor(floor)
    crowd.setPeople(people, agents)
    isStale.current = true
    stage.castShadows()
  }, [stage, crowd, floor, people, agents])
  useEffect(
    () => () => {
      for (const { type, id } of crowd.actors.values()) if (type === 'agent') sceneProbe.delete(id)
    },
    [crowd],
  )

  useFrame(() => {
    // Asking for less movement ends the one that was going on, and that has to be drawn too.
    if (crowd.still !== stage.still) isStale.current = true
    crowd.still = stage.still
    const isMoving = crowd.step(stage.life) && !stage.isPaused
    if (isMoving) stage.keepGoing()
    if (!isMoving && !isStale.current) return
    // One more after the last movement: that is where everything ends up in its place.
    isStale.current = isMoving
    cast.begin()
    for (const actor of crowd.actors.values()) {
      const { x, z, heading, look, sitting } = actor
      base.makeRotationY(heading).setPosition(x, 0, z)
      cast.draw(look, poseNow(actor), base, 1 - sitting)
      if (actor.type === 'agent') sceneProbe.set(actor.id, { x, z, moving: actor.isMoving })
    }
    cast.end()
    stage.castShadows()
  })
  return <primitive object={cast.group} />
}
