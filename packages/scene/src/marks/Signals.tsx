import type { Floor } from '@office/contracts'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CanvasTexture,
  Color,
  type Group,
  LinearFilter,
  QuadraticBezierCurve3,
  ShaderMaterial,
  SRGBColorSpace,
  TubeGeometry,
  Vector3,
} from 'three'
import type { Crowd } from '../figures/Crowd.ts'
import type { Footprint } from '../geometry/footprint.ts'
import type { Stage } from '../stage.ts'
import type { SceneSelection, SceneSignal } from '../types.ts'
import { Flight, keyOf, takeNew } from './flight.ts'
import { find, topPointOf } from './locate.ts'

/** Without movement the whole line is there for a moment, and then it is not. */
const STILL_SECONDS = 2.5

/** In pixels: a signal has to be seen the same from far away and from close by. */
const LINE = 1.5
const EDGE = 3
const HEAD = 4.5
const HALO = 17

/** `mat` for what is not of an agent, and `card` for the edge, from docs/direccion-visual.md. */
const INK = { light: '#1d5a4b', dark: '#7fd3b6' }
const PAPER = { light: '#ffffff', dark: '#0f1815' }

interface Trip {
  key: string
  curve: QuadraticBezierCurve3
  color: string
  flight: Flight
}

/** A light that goes from one desk to another when work changes hands. */
export function Signals({
  stage,
  crowd,
  floor,
  footprints,
  signals,
  theme,
}: {
  stage: Stage
  crowd: Crowd
  floor: Floor
  footprints: readonly Footprint[]
  signals: readonly SceneSignal[]
  theme: 'light' | 'dark'
}) {
  const [trips, setTrips] = useState<readonly Trip[]>([])

  useEffect(() => {
    const fresh = takeNew(signals)
    if (fresh.length === 0) return
    const pointOf = (selection: SceneSelection) => {
      const found = find(selection, floor, footprints, crowd)
      if (!found) return null
      const { x, y, z } = topPointOf(found)
      return new Vector3(x, y - 0.08, z)
    }
    const now = performance.now()
    const next = fresh.flatMap((signal): Trip[] => {
      const { from, to } = signal
      const [start, end] = [pointOf(from), pointOf(to)]
      // One of the two is not in this plan: half a signal says nothing.
      if (!start || !end) return []
      const middle = start.clone().add(end).multiplyScalar(0.5)
      middle.y += 0.9 + 0.22 * start.distanceTo(end)
      const live = from.type === 'agent' ? crowd.actors.get(`agent:${from.id}`)?.live : null
      const curve = new QuadraticBezierCurve3(start, middle, end)
      const color = live?.color ?? INK[theme]
      return [{ key: keyOf(signal), curve, color, flight: new Flight(now) }]
    })
    // Behind another tab nothing is drawn, so none of them would ever end: the old ones make room.
    setTrips((before) => [...before.filter(({ flight }) => !flight.isOld(now)), ...next])
  }, [signals, floor, footprints, crowd, theme])

  return trips.map((trip) => (
    <Arc
      key={trip.key}
      stage={stage}
      trip={trip}
      paper={PAPER[theme]}
      onEnd={() => setTrips((before) => before.filter((each) => each !== trip))}
    />
  ))
}

function Arc({
  stage,
  trip: { curve, color, flight },
  paper,
  onEnd,
}: {
  stage: Stage
  trip: Trip
  paper: string
  onEnd: () => void
}) {
  const [isStill, setIsStill] = useState(stage.still)
  const head = useRef<Group>(null)
  const { pixel, line, edge, progress, halo } = useMemo(() => {
    const pixel = 1 / stage.rig.pose.zoom
    const progress = { at: { value: 0 }, fade: { value: 1 } }
    const strand = (width: number, ink: string) => ({
      tube: new TubeGeometry(curve, 56, width * pixel, 7),
      material: trail(ink, progress),
    })
    return {
      pixel,
      progress,
      line: strand(LINE, color),
      edge: strand(EDGE, paper),
      halo: glow(color),
    }
  }, [stage, curve, color, paper])
  const end = useRef(onEnd)
  end.current = onEnd
  useEffect(
    () => () => {
      for (const { tube, material } of [line, edge]) {
        tube.dispose()
        material.dispose()
      }
      halo.dispose()
      stage.wake()
    },
    [stage, line, edge, halo],
  )
  useEffect(() => {
    stage.wake()
    if (!isStill) return
    const timer = setTimeout(() => end.current(), STILL_SECONDS * 1000)
    return () => clearTimeout(timer)
  }, [stage, isStill])

  useFrame(() => {
    // Also when less movement is asked for with the light halfway.
    if (stage.still && !isStill) setIsStill(true)
    flight.advance(stage.life, { isStill: stage.still || isStill, now: performance.now() })
    progress.at.value = flight.at
    progress.fade.value = flight.fade
    if (head.current) {
      curve.getPoint(flight.at, head.current.position)
      head.current.scale.setScalar(Math.max(0.001, flight.fade) * pixel)
      head.current.visible = !flight.isOver
    }
    if (flight.isOver) end.current()
    else if (!stage.still && !isStill && !stage.isPaused) stage.keepGoing()
  })

  return (
    <>
      <mesh geometry={edge.tube} material={edge.material} renderOrder={6} />
      <mesh geometry={line.tube} material={line.material} renderOrder={7} />
      {!isStill && (
        <group ref={head}>
          <sprite scale={2 * HALO} renderOrder={7}>
            <spriteMaterial map={halo} depthTest={false} depthWrite={false} toneMapped={false} />
          </sprite>
          <mesh renderOrder={8}>
            <sphereGeometry args={[HEAD, 20, 14]} />
            <meshBasicMaterial color={color} depthTest={false} transparent toneMapped={false} />
          </mesh>
          <mesh renderOrder={9}>
            <sphereGeometry args={[HEAD * 0.6, 16, 12]} />
            <meshBasicMaterial color="#ffffff" depthTest={false} transparent toneMapped={false} />
          </mesh>
        </group>
      )}
    </>
  )
}

/** The light around the light. */
function glow(color: string): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const context = canvas.getContext('2d')
  if (context) {
    const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32)
    const ink = new Color(color).getStyle()
    const at = (alpha: number) => ink.replace('rgb(', 'rgba(').replace(')', `,${alpha})`)
    gradient.addColorStop(0, at(0.75))
    gradient.addColorStop(0.35, at(0.32))
    gradient.addColorStop(1, at(0))
    context.fillStyle = gradient
    context.fillRect(0, 0, 64, 64)
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.generateMipmaps = false
  texture.minFilter = LinearFilter
  return texture
}

/** It stays behind the light and fades from where it started: something has just gone by. */
function trail(ink: string, progress: { at: { value: number }; fade: { value: number } }) {
  return new ShaderMaterial({
    transparent: true,
    // It goes over the walls: what matters is from whom and to whom, not what is in between.
    depthTest: false,
    depthWrite: false,
    uniforms: { ink: { value: new Color(ink) }, ...progress },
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
        if ( vAlong > at ) discard;
        // With the light at the end, the start goes away first.
        float left = smoothstep( ( 1.0 - fade ) * 1.2 - 0.2, ( 1.0 - fade ) * 1.2, vAlong );
        gl_FragColor = vec4( ink, 0.92 * left );
        #include <colorspace_fragment>
      }
    `,
  })
}
