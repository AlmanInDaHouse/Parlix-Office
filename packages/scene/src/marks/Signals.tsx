import type { Floor } from '@office/contracts'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Color,
  type Mesh,
  QuadraticBezierCurve3,
  ShaderMaterial,
  TubeGeometry,
  Vector3,
} from 'three'
import type { Crowd } from '../figures/Crowd.ts'
import type { Footprint } from '../geometry/footprint.ts'
import type { Stage } from '../stage.ts'
import type { SceneSelection, SceneSignal } from '../types.ts'
import { find, topPointOf } from './locate.ts'

const TRAVEL_SECONDS = 1.5
const FADE_SECONDS = 0.7
/** Without movement the whole line is there for a moment, and then it is not. */
const STILL_SECONDS = 2.5

const MAT = { light: '#1d5a4b', dark: '#7fd3b6' }

/**
 * The ones that have already been shown, for as long as the page is open. They are events of the
 * office: seeing the same one again when coming back to this screen would be telling something false.
 */
const played = new Set<number>()

interface Flight {
  id: number
  curve: QuadraticBezierCurve3
  color: string
}

/** A light that goes from one desk to another when work changes hands. */
export function Signals({
  stage,
  crowd,
  floor,
  footprints,
  signals,
  theme,
  speed = 1,
}: {
  stage: Stage
  crowd: Crowd
  floor: Floor
  footprints: readonly Footprint[]
  signals: readonly SceneSignal[]
  theme: 'light' | 'dark'
  speed?: number
}) {
  const [flights, setFlights] = useState<readonly Flight[]>([])

  useEffect(() => {
    const isNew = signals.filter(({ id }) => !played.has(id))
    if (isNew.length === 0) return
    for (const { id } of isNew) played.add(id)
    const pointOf = (selection: SceneSelection) => {
      const found = find(selection, floor, footprints, crowd)
      if (!found) return null
      const { x, y, z } = topPointOf(found)
      return new Vector3(x, y - 0.08, z)
    }
    const next = isNew.flatMap(({ id, from, to }): Flight[] => {
      const [start, end] = [pointOf(from), pointOf(to)]
      // One of the two is not in this plan: half a signal says nothing.
      if (!start || !end) return []
      const middle = start.clone().add(end).multiplyScalar(0.5)
      middle.y += 0.9 + 0.22 * start.distanceTo(end)
      const live = from.type === 'agent' ? crowd.actors.get(`agent:${from.id}`)?.live : null
      const curve = new QuadraticBezierCurve3(start, middle, end)
      return [{ id, curve, color: live?.color ?? MAT[theme] }]
    })
    setFlights((now) => [...now, ...next])
  }, [signals, floor, footprints, crowd, theme])

  return flights.map((flight) => (
    <Arc
      key={flight.id}
      stage={stage}
      flight={flight}
      speed={speed}
      onEnd={() => setFlights((now) => now.filter(({ id }) => id !== flight.id))}
    />
  ))
}

function Arc({
  stage,
  flight: { curve, color },
  speed,
  onEnd,
}: {
  stage: Stage
  flight: Flight
  speed: number
  onEnd: () => void
}) {
  const [isStill] = useState(stage.still)
  const elapsed = useRef(0)
  const head = useRef<Mesh>(null)
  const { tube, material } = useMemo(
    () => ({ tube: new TubeGeometry(curve, 56, 0.021, 7), material: trail(color) }),
    [curve, color],
  )
  const end = useRef(onEnd)
  end.current = onEnd
  useEffect(
    () => () => {
      tube.dispose()
      material.dispose()
      stage.wake()
    },
    [stage, tube, material],
  )
  useEffect(() => {
    stage.wake()
    if (!isStill) return
    const timer = setTimeout(() => end.current(), STILL_SECONDS * 1000)
    return () => clearTimeout(timer)
  }, [stage, isStill])

  useFrame(() => {
    const { at, fade } = material.uniforms
    if (!at || !fade) return
    if (isStill) {
      at.value = 2
      fade.value = 1
      return
    }
    elapsed.current += stage.step * speed
    const t = Math.min(1, elapsed.current / TRAVEL_SECONDS)
    const eased = t * t * (3 - 2 * t)
    at.value = eased
    fade.value = 1 - Math.max(0, (elapsed.current - TRAVEL_SECONDS) / FADE_SECONDS)
    if (head.current) {
      curve.getPoint(eased, head.current.position)
      head.current.scale.setScalar(Math.max(0.001, fade.value))
    }
    if (fade.value <= 0) end.current()
    else stage.keepGoing()
  })

  return (
    <>
      <mesh geometry={tube} material={material} renderOrder={6} />
      {!isStill && (
        <mesh ref={head} renderOrder={7}>
          <sphereGeometry args={[0.085, 16, 12]} />
          <meshBasicMaterial
            color={new Color(color).lerp(new Color('#ffffff'), 0.55)}
            toneMapped={false}
          />
        </mesh>
      )}
    </>
  )
}

/** Bright next to the light and thinner behind it, like something that has just gone by. */
function trail(color: string) {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { ink: { value: new Color(color) }, at: { value: 0 }, fade: { value: 1 } },
    vertexShader: /* glsl */ `
      varying float vAlong;
      void main() {
        vAlong = uv.x;
        gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlong;
      uniform vec3 ink;
      uniform float at;
      uniform float fade;
      void main() {
        float behind = at - vAlong;
        if ( behind < 0.0 ) discard;
        float glow = at > 1.5 ? 0.0 : exp( -behind * 9.0 );
        float alpha = at > 1.5 ? 0.95 : mix( 0.42, 1.0, glow );
        gl_FragColor = vec4( mix( ink, vec3( 1.0 ), glow * 0.45 ), alpha * fade );
        #include <colorspace_fragment>
      }
    `,
  })
}
