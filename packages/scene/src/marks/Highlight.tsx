import type { Floor } from '@office/contracts'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import type { BufferGeometry, Group } from 'three'
import type { Crowd } from '../figures/Crowd.ts'
import { Boxes } from '../geometry/boxes.ts'
import type { Footprint } from '../geometry/footprint.ts'
import { outlineOf } from '../geometry/outline.ts'
import { ribbon } from '../geometry/ribbon.ts'
import { type FloorPoint, toWorld } from '../geometry/world.ts'
import type { Stage } from '../stage.ts'
import type { SceneSelection } from '../types.ts'
import { type Fixed, findFixed } from './locate.ts'

/** `mat` on `card`, from docs/direccion-visual.md: a line with a border, to be seen on any floor. */
const INK = {
  light: { line: '#1d5a4b', border: '#ffffff' },
  dark: { line: '#7fd3b6', border: '#0f1815' },
}

/** The mark around what is selected, or a lighter one around what is under the cursor. */
export function Highlight({
  stage,
  crowd,
  floor,
  footprints,
  about,
  theme,
  isSoft = false,
}: {
  stage: Stage
  crowd: Crowd
  floor: Floor
  footprints: readonly Footprint[]
  about: SceneSelection
  theme: 'light' | 'dark'
  isSoft?: boolean
}) {
  const group = useRef<Group>(null)
  const { type, id } = about
  const isFigure = type === 'agent' || type === 'person'
  const shapes = useMemo(() => {
    if (isFigure) return ring()
    const found = findFixed({ type, id }, floor, footprints)
    return found && shapesOf(found)
  }, [isFigure, type, id, floor, footprints])
  useEffect(() => {
    stage.wake()
    return () => {
      for (const shape of Object.values(shapes ?? {})) shape?.dispose()
      stage.wake()
    }
  }, [stage, shapes])

  // Figures take their mark with them. They are looked for in every frame because they arrive after
  // the first drawing, another plan brings others, and any of them may leave.
  useFrame(() => {
    const mark = group.current
    if (!mark) return
    const actor = isFigure ? crowd.actors.get(`${type}:${id}`) : undefined
    mark.visible = !isFigure || actor !== undefined
    mark.position.set(actor?.x ?? 0, 0, actor?.z ?? 0)
  })
  if (!shapes) return null

  const { line, border } = INK[theme]
  return (
    <group ref={group}>
      {shapes.fill && !isSoft && (
        <mesh geometry={shapes.fill} renderOrder={1}>
          <meshBasicMaterial
            color={line}
            transparent
            opacity={theme === 'light' ? 0.17 : 0.2}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      )}
      <mesh geometry={shapes.border} renderOrder={2}>
        <meshBasicMaterial
          color={border}
          transparent
          opacity={isSoft ? 0.4 : 0.92}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      <mesh geometry={shapes.line} renderOrder={3}>
        <meshBasicMaterial
          color={line}
          transparent
          opacity={isSoft ? 0.55 : 1}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
    </group>
  )
}

interface Shapes {
  line: BufferGeometry
  border: BufferGeometry
  fill?: BufferGeometry
}

/** Around the feet of whoever it is, wherever they are. */
function ring(): Shapes {
  const circle: FloorPoint[] = Array.from({ length: 40 }, (_, i) => {
    const turn = (i / 40) * 2 * Math.PI
    return { x: 0.46 * Math.cos(turn), z: 0.46 * Math.sin(turn) }
  })
  return draw([circle], 0.018, 0.055)
}

function shapesOf(found: Fixed): Shapes {
  if (found.kind === 'room') {
    const { rects } = found.room
    const fill = new Boxes()
    for (const { x, z, w, d } of rects) {
      fill.floor(toWorld(x), toWorld(z), toWorld(w), toWorld(d), 0.007)
    }
    return { ...draw(outlineOf(rects, -0.2), 0.014, 0.07), fill: fill.build() }
  }
  const { x, z, w, d, rotation, bottom } = found.footprint
  const [sin, cos] = [Math.sin(rotation), Math.cos(rotation)]
  const [halfW, halfD] = [w / 2 + 0.06, d / 2 + 0.06]
  const corner = (across: number, deep: number): FloorPoint => ({
    x: x + across * halfW * cos + deep * halfD * sin,
    z: z - across * halfW * sin + deep * halfD * cos,
  })
  const base = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]
  return draw([base], bottom + 0.018, 0.05)
}

function draw(lines: FloorPoint[][], y: number, width: number) {
  return {
    line: ribbon(lines, width, { closed: true, y: y + 0.002 }),
    border: ribbon(lines, width * 2.1, { closed: true, y }),
  }
}
