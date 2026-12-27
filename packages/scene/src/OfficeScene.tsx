import type { Floor } from '@office/contracts'
import type { DepartmentCard } from '@office/contracts/api'
import { Canvas, useFrame } from '@react-three/fiber'
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { NeutralToneMapping } from 'three'
import { CameraRig } from './camera/CameraRig.tsx'
import { scaleTeller } from './camera/scale.ts'
import { pieceSpec } from './catalog/index.ts'
import { Crowd, topOf } from './figures/Crowd.ts'
import { Figures } from './figures/Figures.tsx'
import { footprintOf } from './geometry/footprint.ts'
import { worldBounds } from './geometry/world.ts'
import { pick } from './input/pick.ts'
import { usePointer } from './input/usePointer.ts'
import { daylightAt } from './light/daylight.ts'
import { Lamplight } from './light/Lamplight.tsx'
import { Occlusion } from './light/Occlusion.tsx'
import { Sunlight } from './light/Sunlight.tsx'
import { createOfficeLight } from './light/shading.ts'
import { Highlight } from './marks/Highlight.tsx'
import { Lettering } from './marks/Lettering.tsx'
import { find, topPointOf, viewOf } from './marks/locate.ts'
import { Signals } from './marks/Signals.tsx'
import { createMaterials, disposeMaterials } from './materials/materials.ts'
import { useTextures } from './materials/textures.ts'
import { useFinishes } from './materials/useFinishes.ts'
import { STYLE } from './overlay/style.ts'
import { type NameTag, Tags } from './overlay/Tags.tsx'
import { Furniture } from './pieces/Furniture.tsx'
import { Shell, SLAB, TO_CAMERA } from './shell/Shell.tsx'
import { Table } from './shell/Table.tsx'
import { Stage } from './stage.ts'
import type { OfficeSceneProps, SceneSelection } from './types.ts'

const NOON = 12
/** The light changes in steps of three minutes: more than enough for a clock, and it is cheap. */
const STEP_HOURS = 0.05
const NONE: readonly never[] = []

/** People and agents are not furniture: `Figures` draws them, because they move. */
const isFigure = (piece: string) => piece.startsWith('avatar.')
const isSame = (a: SceneSelection | null, b: SceneSelection | null) =>
  a === b || (a?.type === b?.type && a?.id === b?.id)

/** Draws the office from data. It knows nothing about the network, and it never writes anything. */
export function OfficeScene(props: OfficeSceneProps) {
  const { plan, floorId, view = 'isometric', theme = 'light' } = props
  const { reducedMotion = false, speed = 1 } = props
  const { agents, people = NONE, devices = NONE, selected = null, onSelect } = props
  const floor = plan.floors.find((candidate) => candidate.id === floorId) ?? plan.floors[0]
  const [stage] = useState(() => new Stage())
  const [crowd] = useState(() => new Crowd())
  useLayoutEffect(
    () => stage.setPace({ still: reducedMotion, speed }),
    [stage, reducedMotion, speed],
  )
  useEffect(() => stage.look(view), [stage, view])

  const wrapper = useRef<HTMLDivElement>(null)
  const [hovered, setHovered] = useState<SceneSelection | null>(null)
  const hover = useCallback((next: SceneSelection | null) => {
    setHovered((before) => (isSame(before, next) ? before : next))
  }, [])
  const footprints = useMemo(
    () =>
      floor?.objects
        .filter((object) => !isFigure(object.piece))
        .map((object) => footprintOf(object, floor, TO_CAMERA)) ?? [],
    [floor],
  )
  const under = (at: { x: number; y: number }) =>
    floor
      ? pick(stage.rig.pose, stage.size, at, {
          floor,
          footprints,
          figures: [...crowd.actors.values()].map((actor) => ({
            type: actor.type,
            id: actor.id,
            x: actor.x,
            z: actor.z,
            top: topOf(actor),
          })),
        })
      : null
  usePointer(wrapper, stage, {
    onPress: (at) => onSelect?.(under(at)),
    onHover: (at) => {
      const now = at && under(at)
      // The floor of a room is everywhere: lighting it up all the time would only be noise.
      hover(now && now.type !== 'room' ? now : null)
    },
    onLeave: () => onSelect?.(null),
  })
  const select = useCallback((selection: SceneSelection) => onSelect?.(selection), [onSelect])

  const names = useMemo(() => {
    if (!floor) return []
    const titleOf = ({ type, id }: SceneSelection): Pick<NameTag, 'title' | 'detail'> | null => {
      if (type === 'person') {
        const card = people.find(({ personId }) => personId === id)
        return card ? { title: card.name, detail: card.jobTitle } : null
      }
      if (type === 'device') {
        const card = devices.find(({ deviceId }) => deviceId === id)
        if (card) return { title: card.name, detail: null }
      }
      const found = find({ type, id }, floor, footprints, crowd)
      if (found?.kind === 'room') return { title: found.room.name, detail: null }
      if (found?.kind !== 'object') return null
      return { title: pieceSpec(found.footprint.object.piece)?.name ?? 'Pieza', detail: null }
    }
    // Under the cursor only people say who they are: naming every chair would be too much.
    const about = [selected, hovered?.type === 'person' && !isSame(hovered, selected) && hovered]
    return about.flatMap((selection): NameTag[] => {
      const title = selection && titleOf(selection)
      if (!title) return []
      const at = () => {
        const found = find(selection, floor, footprints, crowd)
        return found && topPointOf(found)
      }
      return [{ key: `name:${selection.type}:${selection.id}`, ...title, at }]
    })
  }, [floor, footprints, crowd, people, devices, selected, hovered])

  if (!floor) return null
  return (
    <section
      ref={wrapper}
      className="office-scene"
      data-theme={theme}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: it is moved with the arrows, like a map
      tabIndex={0}
      aria-label={`${plan.name}, en 3D. Flechas para moverte, más y menos para acercarte o alejarte, cero para verla entera.`}
    >
      <style href="office-scene" precedence="default">
        {STYLE}
      </style>
      <Canvas
        orthographic
        frameloop="demand"
        shadows="percentage"
        dpr={[1, 2]}
        gl={{ antialias: true, toneMapping: NeutralToneMapping, toneMappingExposure: 1 }}
        style={{ cursor: hovered ? 'pointer' : 'grab' }}
        aria-hidden
      >
        <Suspense>
          <Model
            {...props}
            floor={floor}
            stage={stage}
            crowd={crowd}
            footprints={footprints}
            hovered={hovered}
          />
        </Suspense>
      </Canvas>
      <Tags
        stage={stage}
        crowd={crowd}
        agents={agents}
        names={names}
        theme={theme}
        selected={selected}
        hovered={hovered}
        onHover={hover}
        onSelect={select}
      />
    </section>
  )
}

interface ModelProps extends OfficeSceneProps {
  floor: Floor
  stage: Stage
  crowd: Crowd
  footprints: ReturnType<typeof footprintOf>[]
  hovered: SceneSelection | null
}

function Model({
  floor,
  stage,
  crowd,
  footprints,
  hovered,
  agents,
  people,
  departments = NONE as readonly DepartmentCard[],
  signals = NONE,
  selected = null,
  focus = null,
  hour = NOON,
  theme = 'light',
  onReady,
  onScale,
}: ModelProps) {
  const { photos, textures } = useTextures()
  const light = useMemo(createOfficeLight, [])
  const materials = useMemo(() => createMaterials(light, textures), [light, textures])
  useEffect(() => () => disposeMaterials(materials), [materials])
  const finishes = useFinishes(floor, photos)
  const step = Math.round(hour / STEP_HOURS)
  const now = useMemo(() => daylightAt(step * STEP_HOURS), [step])
  const bounds = useMemo(() => worldBounds(floor), [floor])
  const marked = { stage, crowd, floor, footprints, theme }

  return (
    <>
      <CameraRig stage={stage} bounds={bounds} />
      <Sunlight stage={stage} now={now} bounds={bounds} />
      <Lamplight
        stage={stage}
        floor={floor}
        footprints={footprints}
        bounds={bounds}
        light={light}
        materials={materials}
        amount={now.lamps}
      />
      <Table bounds={bounds} y={-SLAB} theme={theme} light={light} />
      <Shell stage={stage} floor={floor} materials={materials} finishes={finishes} light={light} />
      <Lettering
        stage={stage}
        floor={floor}
        footprints={footprints}
        departments={departments}
        finishes={finishes}
        light={light}
      />
      <Furniture stage={stage} footprints={footprints} materials={materials} />
      <Figures
        stage={stage}
        crowd={crowd}
        floor={floor}
        agents={agents}
        people={people}
        light={light}
      />
      {selected && <Highlight {...marked} about={selected} />}
      {hovered && !isSame(hovered, selected) && <Highlight {...marked} about={hovered} isSoft />}
      <Signals {...marked} signals={signals} />
      <Occlusion light={light} bounds={bounds} tableY={-SLAB} version={floor} />
      <Focus {...marked} focus={focus} />
      <Overlay stage={stage} onReady={onReady} onScale={onScale} />
    </>
  )
}

/** Takes the camera to what is asked for, every time that it is asked for. */
function Focus({
  stage,
  crowd,
  floor,
  footprints,
  focus,
}: Pick<ModelProps, 'stage' | 'crowd' | 'floor' | 'footprints'> & {
  focus: SceneSelection | null
}) {
  const latest = useRef({ floor, footprints })
  latest.current = { floor, footprints }
  useEffect(() => {
    if (!focus) return
    const found = find(focus, latest.current.floor, latest.current.footprints, crowd)
    if (!found) return
    const { x, z, meters } = viewOf(found)
    stage.goTo({ x, z }, meters)
  }, [stage, crowd, focus])
  return null
}

/** Last in the frame: what floats over the canvas moves with what has just been placed. */
function Overlay({ stage, onReady, onScale }: Pick<ModelProps, 'stage' | 'onReady' | 'onScale'>) {
  const isReady = useRef(false)
  const latest = useRef(onScale)
  latest.current = onScale
  useEffect(() => {
    const scale = scaleTeller((pixels) => latest.current?.(pixels))
    const see = () => scale.see(stage.rig.pose.zoom)
    stage.onDraw.add(see)
    return () => {
      stage.onDraw.delete(see)
      scale.stop()
    }
  }, [stage])
  useFrame(() => {
    for (const draw of stage.onDraw) draw()
    if (isReady.current) return
    isReady.current = true
    onReady?.()
  })
  return null
}
