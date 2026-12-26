import type { AgentLive } from '@office/contracts/api'
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import { type Group, MathUtils } from 'three'
import type { Spot } from '../geometry/places.ts'
import { sceneProbe } from '../probe.ts'

const SPEED = 2.4 // metres per second, a brisk walk

/** PHASE 0: a box that goes where the database says. The scene lane replaces it with a figure. */
export function AgentBox({ agent, spot, jump }: { agent: AgentLive; spot: Spot; jump: boolean }) {
  const group = useRef<Group>(null)
  const invalidate = useThree((state) => state.invalidate)

  // A new spot has to wake the frame loop, which only runs on demand.
  useEffect(() => invalidate(), [invalidate, spot.x, spot.z])
  useEffect(() => () => void sceneProbe.delete(agent.agentId), [agent.agentId])

  useFrame((_state, delta) => {
    const node = group.current
    if (!node) return
    const [dx, dz] = [spot.x - node.position.x, spot.z - node.position.z]
    const distance = Math.hypot(dx, dz)
    const step = jump || !sceneProbe.has(agent.agentId) ? distance : Math.min(delta, 0.1) * SPEED
    const moving = distance > step
    if (moving) {
      node.position.x += (dx / distance) * step
      node.position.z += (dz / distance) * step
      node.rotation.y = MathUtils.damp(node.rotation.y, Math.atan2(dx, dz), 10, delta)
      invalidate()
    } else {
      node.position.set(spot.x, 0, spot.z)
      node.rotation.y = spot.rotation
    }
    sceneProbe.set(agent.agentId, { x: node.position.x, z: node.position.z, moving })
  })

  return (
    <group ref={group}>
      <mesh position={[0, 0.55, 0]} castShadow>
        <boxGeometry args={[0.5, 1.1, 0.4]} />
        <meshStandardMaterial color={agent.color} roughness={0.6} />
      </mesh>
      <mesh position={[0, 0.95, 0.21]}>
        <boxGeometry args={[0.3, 0.1, 0.02]} />
        <meshStandardMaterial color="#fdfaf3" emissive="#fdfaf3" emissiveIntensity={0.4} />
      </mesh>
    </group>
  )
}
