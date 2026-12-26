import { type Floor, type Wall, wallLengthMeters } from '@office/contracts'
import { toWorld } from '../geometry/world.ts'

/** Walls are cut at half height so that the inside is always visible. */
const CUT_HEIGHT = 1.1

export function Walls({ floor }: { floor: Floor }) {
  return floor.walls.flatMap((wall) =>
    solidStretches(wall).map(([from, to]) => {
      const length = wallLengthMeters(wall)
      const middle = (from + to) / 2 / length
      const x = toWorld(wall.a.x + (wall.b.x - wall.a.x) * middle)
      const z = toWorld(wall.a.z + (wall.b.z - wall.a.z) * middle)
      const alongX = wall.a.z === wall.b.z
      const size: [number, number, number] = alongX
        ? [to - from, CUT_HEIGHT, wall.thicknessMeters]
        : [wall.thicknessMeters, CUT_HEIGHT, to - from]
      const glass = wall.material === 'glass'
      return (
        <mesh key={`${wall.id}:${from}`} position={[x, CUT_HEIGHT / 2, z]} castShadow={!glass}>
          <boxGeometry args={size} />
          <meshStandardMaterial
            color={glass ? '#bcd6dd' : wall.material === 'wood' ? '#b08a5e' : '#f3f1ec'}
            transparent={glass}
            opacity={glass ? 0.35 : 1}
            roughness={glass ? 0.1 : 0.9}
          />
        </mesh>
      )
    }),
  )
}

/** The parts of a wall that touch the floor: everything except doors and gaps. */
export function solidStretches(wall: Wall): [number, number][] {
  const passages = wall.openings
    .filter((opening) => opening.kind !== 'window')
    .map((opening) => [opening.offsetMeters, opening.offsetMeters + opening.widthMeters] as const)
    .sort((a, b) => a[0] - b[0])
  const stretches: [number, number][] = []
  let start = 0
  for (const [from, to] of passages) {
    if (from - start > 0.01) stretches.push([start, from])
    start = to
  }
  const length = wallLengthMeters(wall)
  if (length - start > 0.01) stretches.push([start, length])
  return stretches
}
