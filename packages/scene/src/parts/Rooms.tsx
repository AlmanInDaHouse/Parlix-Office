import type { Floor, FloorFinish } from '@office/contracts'
import { toWorld } from '../geometry/world.ts'

const FINISH: Record<FloorFinish, string> = {
  oak: '#d9bd94',
  walnut: '#94704e',
  concrete: '#b9b8b3',
  terrazzo: '#dcd8cf',
  tile: '#e6e4de',
  'carpet-grey': '#9a9c9e',
  'carpet-blue': '#7f95ab',
  'carpet-green': '#97a88a',
  'carpet-clay': '#c39a83',
}
const SLAB = 0.12

export function Rooms({ floor }: { floor: Floor }) {
  return floor.rooms.flatMap((room) =>
    room.rects.map((rect) => (
      <mesh
        key={`${room.id}:${rect.x}:${rect.z}`}
        position={[toWorld(rect.x + rect.w / 2), -SLAB / 2, toWorld(rect.z + rect.d / 2)]}
        receiveShadow
      >
        <boxGeometry args={[toWorld(rect.w), SLAB, toWorld(rect.d)]} />
        <meshStandardMaterial color={FINISH[room.floor]} roughness={0.85} />
      </mesh>
    )),
  )
}
