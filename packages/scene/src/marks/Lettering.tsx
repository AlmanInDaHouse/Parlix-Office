import { type Floor, roomAreaSquareMeters } from '@office/contracts'
import type { DepartmentCard } from '@office/contracts/api'
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useState } from 'react'
import { BufferAttribute, BufferGeometry, type CanvasTexture, MeshStandardMaterial } from 'three'
import { VIEW_ANGLES } from '../camera/rig.ts'
import type { Footprint } from '../geometry/footprint.ts'
import { litBy, type OfficeLight } from '../light/shading.ts'
import { averageOf, drawing, picture } from '../materials/mipmaps.ts'
import type { Finishes } from '../materials/useFinishes.ts'
import type { Stage } from '../stage.ts'
import { type Ink, inkOn } from './ink.ts'
import { type LetteringBlock, placeLettering, scoreOf } from './placeLettering.ts'

type Room = Floor['rooms'][number]
type Font = (size: number, weight: number) => string

/** Pixels for the height of the letters. Every other measure here is relative to it. */
const EM = 84
const LINE = 1.04
/** The area goes under the name, smaller. */
const AREA = { size: 0.6, height: 0.78 }
/** The square with the colour of the department goes before the area, or before the name without it. */
const MARK = { size: 0.42, indent: 0.6 }
/** On carpets too: they are 12 mm thick. */
const OVER_FLOOR = 0.015
/** The plan has its own place for a name when it is this much better than the one of the model. */
const WORTH_MOVING = 1.1

const NO_FLOOR = [255, 255, 255] as const

const meters = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 })

/**
 * The name and the area of each room, painted on its floor like on the models of a studio. Seen from
 * above there is more floor in sight, so some names have a better place there: those change over
 * while the camera moves.
 */
export function Lettering({
  stage,
  floor,
  footprints,
  departments,
  finishes,
  light,
}: {
  stage: Stage
  floor: Floor
  footprints: readonly Footprint[]
  departments: readonly DepartmentCard[]
  finishes: Finishes
  light: OfficeLight
}) {
  const canvas = useThree((state) => state.gl.domElement)
  const font = useMemo<Font>(
    // The narrow voice of the typeface, the one for labels. It goes here because setting the font of a
    // canvas forgets the width it had.
    () => (size, weight) =>
      `${weight} semi-condensed ${size}px ${getComputedStyle(canvas).fontFamily}`,
    [canvas],
  )
  const [isReady, setIsReady] = useState(false)
  useEffect(() => {
    let isHere = true
    // A canvas does not wait for the typeface: it would be painted with another one.
    document.fonts
      .load(font(EM, 600))
      .catch(() => null)
      .then(() => isHere && setIsReady(true))
    return () => {
      isHere = false
    }
  }, [font])

  const painted = useMemo(() => {
    if (!isReady) return null
    const { texture, geometry, views } = paint(floor, footprints, departments, finishes, font)
    const material = litBy(
      light,
      new MeshStandardMaterial({
        map: texture,
        transparent: true,
        vertexColors: true,
        depthWrite: false,
        roughness: 0.92,
      }),
    )
    return { texture, geometry, views, material, turn: -1 }
  }, [isReady, floor, footprints, departments, finishes, font, light])
  useEffect(() => {
    stage.wake()
    return () => {
      painted?.texture.dispose()
      painted?.geometry.dispose()
      painted?.material.dispose()
    }
  }, [stage, painted])

  useFrame(() => {
    if (!painted) return
    const [low, high] = [VIEW_ANGLES.isometric.elevation, VIEW_ANGLES.top.elevation]
    const turn = Math.max(0, Math.min(1, (stage.rig.pose.elevation - low) / (high - low)))
    if (turn === painted.turn) return
    painted.turn = turn
    const alpha = {
      both: 1,
      isometric: Math.max(0, 1 - turn / 0.4),
      top: Math.max(0, (turn - 0.6) / 0.4),
    }
    const colors = painted.geometry.getAttribute('color')
    painted.views.forEach((view, i) => {
      for (let corner = 0; corner < 4; corner++) colors.setW(4 * i + corner, alpha[view])
    })
    colors.needsUpdate = true
  })

  return painted ? (
    <mesh geometry={painted.geometry} material={painted.material} receiveShadow renderOrder={1} />
  ) : null
}

/** One way of writing the name of a room. */
interface Words extends LetteringBlock {
  names: readonly string[]
  area: string | null
  /** It reads from the front to the back, like the texts on the side of a plan. */
  isTurned: boolean
}

interface Painted {
  texture: CanvasTexture
  geometry: BufferGeometry
  /** In which view each name is seen. */
  views: ('both' | 'isometric' | 'top')[]
}

function paint(
  floor: Floor,
  footprints: readonly Footprint[],
  departments: readonly DepartmentCard[],
  finishes: Finishes,
  font: Font,
): Painted {
  const inks = new Map([...finishes].map(([name, { map }]) => [name, inkOn(averageOf(map))]))
  const colors = new Map(departments.map(({ departmentId, color }) => [departmentId, color]))
  const markOf = ({ departmentId }: Room) => (departmentId && colors.get(departmentId)) || null
  const ruler = drawing(1, 1).context
  space(ruler)

  const names = floor.rooms.flatMap((room) => {
    const blocks = waysToWrite(room, markOf(room) !== null, ruler, font)
    const place = (view: 'isometric' | 'top') =>
      placeLettering(room, floor, footprints, blocks, view)
    const [model, plan] = [place('isometric'), place('top')]
    const isBetter = scoreOf(plan) > scoreOf(model) * WORTH_MOVING
    const spots = isBetter
      ? ([
          [model, 'isometric'],
          [plan, 'top'],
        ] as const)
      : ([[model, 'both']] as const)
    return spots.flatMap(([spot, view]) => (spot ? [{ room, spot, view }] : []))
  })

  const sheets = names.map(({ spot: { block } }) => {
    const [w, d] = block.isTurned ? [block.d, block.w] : [block.w, block.d]
    return { w: Math.ceil(w * EM), d: Math.ceil(d * EM) }
  })
  const width = Math.max(1, ...sheets.map(({ w }) => w))
  const height = sheets.reduce((sum, { d }) => sum + d, 0) || 1
  const { canvas, context } = drawing(width, height)
  space(context)
  const [positions, uvs, indices]: [number[], number[], number[]] = [[], [], []]
  let top = 0
  names.forEach(({ room, spot }, i) => {
    const { w, d } = sheets[i] ?? { w: 1, d: 1 }
    const ink = inks.get(room.floor) ?? inkOn(NO_FLOOR)
    write(context, spot.block, { top, w, d, ink, mark: markOf(room), font })
    const { x, z } = spot
    const y = OVER_FLOOR
    positions.push(x, y, z, x, y, z + spot.d, x + spot.w, y, z + spot.d, x + spot.w, y, z)
    const [right, high, low] = [w / width, 1 - top / height, 1 - (top + d) / height]
    uvs.push(
      ...(spot.block.isTurned
        ? [right, high, 0, high, 0, low, right, low]
        : [0, high, 0, low, right, low, right, high]),
    )
    indices.push(...[0, 1, 2, 0, 2, 3].map((corner) => 4 * i + corner))
    top += d
  })

  const geometry = new BufferGeometry()
  const up = Float32Array.from(positions, (_, i) => (i % 3 === 1 ? 1 : 0))
  const white = new Float32Array((positions.length / 3) * 4).fill(1)
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('normal', new BufferAttribute(up, 3))
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
  geometry.setAttribute('color', new BufferAttribute(white, 4))
  geometry.setIndex(indices)
  return { texture: picture(canvas), geometry, views: names.map(({ view }) => view) }
}

/** In one line or in two, with the area or without it, across or upwards. */
function waysToWrite(
  room: Room,
  hasMark: boolean,
  ruler: CanvasRenderingContext2D,
  font: Font,
): Words[] {
  const area = `${meters.format(roomAreaSquareMeters(room))} m²`
  const mark = hasMark ? MARK.indent : 0
  const widthOf = (text: string, size: number, weight: number) => {
    ruler.font = font(size * EM, weight)
    return ruler.measureText(text).width / EM + 0.06
  }
  const words = room.name.split(' ')
  const broken = words
    .slice(1)
    .map((_, i) => [words.slice(0, i + 1).join(' '), words.slice(i + 1).join(' ')])
  return [[room.name], ...broken].flatMap((names) =>
    [area, null].flatMap((small): Words[] => {
      const lines = names.map((name, i) => ({
        x: 0,
        z: i * LINE,
        w: (small ? 0 : mark) + widthOf(name, 1, 600),
        d: LINE,
      }))
      const under = names.length * LINE
      if (small)
        lines.push({ x: 0, z: under, w: mark + widthOf(small, AREA.size, 500), d: AREA.height })
      const w = Math.max(...lines.map((line) => line.w))
      const d = under + (small ? AREA.height : 0.08)
      const weight = (names.length === 1 ? 1 : 0.95) * (small ? 1 : 0.8)
      return [
        { names, area: small, isTurned: false, w, d, weight, lines },
        {
          names,
          area: small,
          isTurned: true,
          w: d,
          d: w,
          weight: weight * 0.85,
          // It starts at the front, and its first line is the one on the left.
          lines: lines.map((line) => ({ x: line.z, z: w - line.w, w: line.d, d: line.w })),
        },
      ]
    }),
  )
}

/** With the air between letters that small sizes need. */
function space(context: CanvasRenderingContext2D) {
  if ('letterSpacing' in context) context.letterSpacing = `${EM * 0.015}px`
  context.textBaseline = 'alphabetic'
}

function write(
  context: CanvasRenderingContext2D,
  { names, area }: Words,
  {
    top,
    w,
    d,
    ink,
    mark,
    font,
  }: { top: number; w: number; d: number; ink: Ink; mark: string | null; font: Font },
) {
  const paint = (strength: number) => `rgb(${ink.color.join(' ')} / ${strength})`
  const indent = mark ? EM * MARK.indent : 0
  const square = (y: number) => {
    if (!mark) return
    context.fillStyle = mark
    context.fillRect(EM * 0.04, y, EM * MARK.size, EM * MARK.size)
  }
  context.save()
  context.beginPath()
  context.rect(0, top, w, d)
  context.clip()
  // Transparent, but of the same colour: otherwise the edge of each letter would go grey.
  context.fillStyle = paint(0.008)
  context.fillRect(0, top, w, d)
  if (!area) square(top + EM * 0.41)
  context.fillStyle = paint(ink.strength)
  context.font = font(EM, 600)
  for (const [i, name] of names.entries()) {
    context.fillText(name, area ? 0 : indent, top + EM * (0.83 + i * LINE))
  }
  if (area) {
    const baseline = top + EM * (names.length * LINE + AREA.size * 0.86)
    context.font = font(EM * AREA.size, 500)
    context.fillText(area, indent, baseline)
    square(baseline - EM * MARK.size)
  }
  context.restore()
}
