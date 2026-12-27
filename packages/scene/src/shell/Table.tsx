import { useEffect, useMemo } from 'react'
import {
  Color,
  ExtrudeGeometry,
  type IUniform,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  ShaderMaterial,
  Shape,
  Vector2,
} from 'three'
import type { WorldBounds } from '../geometry/world.ts'
import { litBy, type OfficeLight } from '../light/shading.ts'
import { UNDER } from './order.ts'

/** The cutting mat of docs/direccion-visual.md: what the model stands on, and its scale. */
const MAT = {
  light: { color: '#5b7a6e', line: '#dbe8e1' },
  dark: { color: '#27443c', line: '#a5cfc0' },
}
const THICKNESS = 0.1
const CORNER = 0.35
/** How far the shadow of the mat reaches on the desk. */
const SPREAD = 1.6
export const MAT_MARGIN = 3

export function Table({
  bounds,
  y,
  theme,
  light,
}: {
  bounds: WorldBounds
  /** Height of the top of the mat. */
  y: number
  theme: 'light' | 'dark'
  light: OfficeLight
}) {
  // Whole metres around the building, so that the printed grid ends in a line on every side.
  const minX = Math.floor(bounds.center[0] - bounds.width / 2) - MAT_MARGIN
  const maxX = Math.ceil(bounds.center[0] + bounds.width / 2) + MAT_MARGIN
  const minZ = Math.floor(bounds.center[1] - bounds.depth / 2) - MAT_MARGIN
  const maxZ = Math.ceil(bounds.center[1] + bounds.depth / 2) + MAT_MARGIN
  const [width, depth] = [maxX - minX, maxZ - minZ]
  const [x, z] = [(minX + maxX) / 2, (minZ + maxZ) / 2]

  const mat = useMemo(() => {
    const ink = { value: new Color() }
    const area = { value: new Vector2() }
    const middle = { value: new Vector2() }
    const material = litBy(light, new MeshStandardMaterial({ roughness: 0.86 }), {
      paint: {
        name: 'mat',
        uniforms: { matInk: ink, matSize: area, matMiddle: middle },
        declarations: GRID,
        color: PRINT,
      },
    })
    const mesh = new Mesh(undefined, material)
    mesh.receiveShadow = true
    mesh.renderOrder = UNDER.building
    const strength = { value: 0 }
    const outer = { value: new Vector2(1, 1) }
    const shadow = new Mesh(
      new PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      softShadow({ size: outer, strength }),
    )
    shadow.renderOrder = -1
    return { mesh, material, ink, area, middle, shadow, outer, strength }
  }, [light])
  useEffect(
    () => () => {
      mat.mesh.geometry.dispose()
      mat.material.dispose()
      mat.shadow.geometry.dispose()
      mat.shadow.material.dispose()
    },
    [mat],
  )

  useMemo(() => {
    mat.mesh.geometry.dispose()
    mat.mesh.geometry = sheet(width, depth)
    mat.area.value.set(width, depth)
    mat.middle.value.set(x, z)
  }, [mat, width, depth, x, z])
  mat.material.color.set(MAT[theme].color)
  mat.ink.value.set(MAT[theme].line)

  mat.outer.value.set(width + 2 * SPREAD, depth + 2 * SPREAD)
  mat.strength.value = theme === 'light' ? 0.3 : 0.55
  return (
    <>
      <primitive
        object={mat.shadow}
        position={[x, y - THICKNESS - 0.02, z]}
        scale={[width + 2 * SPREAD, 1, depth + 2 * SPREAD]}
      />
      <primitive object={mat.mesh} position={[x, y, z]} />
    </>
  )
}

function sheet(width: number, depth: number) {
  const [w, d, r] = [width / 2, depth / 2, CORNER]
  const shape = new Shape()
  shape.moveTo(-w + r, -d)
  shape.lineTo(w - r, -d)
  shape.absarc(w - r, -d + r, r, -Math.PI / 2, 0, false)
  shape.lineTo(w, d - r)
  shape.absarc(w - r, d - r, r, 0, Math.PI / 2, false)
  shape.lineTo(-w + r, d)
  shape.absarc(-w + r, d - r, r, Math.PI / 2, Math.PI, false)
  shape.lineTo(-w, -d + r)
  shape.absarc(-w + r, -d + r, r, Math.PI, 1.5 * Math.PI, false)
  const geometry = new ExtrudeGeometry(shape, { depth: THICKNESS, bevelEnabled: false })
  geometry.rotateX(-Math.PI / 2)
  geometry.translate(0, -THICKNESS, 0)
  return geometry
}

/** What the mat casts on the desk. The page behind is the desk, so only its shadow is drawn. */
function softShadow(uniforms: { size: IUniform<Vector2>; strength: IUniform<number> }) {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { ...uniforms, spread: { value: SPREAD } },
    vertexShader: /* glsl */ `
      varying vec2 vAt;
      uniform vec2 size;
      void main() {
        vAt = uv * size;
        gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vAt;
      uniform vec2 size;
      uniform float spread;
      uniform float strength;
      void main() {
        vec2 away = abs( vAt - size * 0.5 ) - ( size * 0.5 - spread * 1.35 );
        float distance = length( max( away, 0.0 ) );
        float dark = 1.0 - smoothstep( 0.0, spread * 1.3, distance );
        gl_FragColor = vec4( 0.0, 0.02, 0.015, dark * dark * strength );
      }
    `,
  })
}

const GRID = /* glsl */ `
uniform vec3 matInk;
uniform vec2 matSize;
uniform vec2 matMiddle;
// Never thinner than a pixel: from far away a line fades instead of flickering.
float matLine( vec2 at, float period, float width ) {
  vec2 pixel = max( fwidth( at ), vec2( 1e-4 ) );
  vec2 wide = max( vec2( width ), pixel );
  vec2 away = abs( fract( at / period - 0.5 ) - 0.5 ) * period;
  vec2 line = clamp( ( wide - away * 2.0 ) / pixel * 0.5 + 0.5, 0.0, 1.0 ) * ( width / wide );
  return max( line.x, line.y );
}
`

const PRINT = /* glsl */ `
{
  vec2 at = vOfficePosition.xz;
  vec2 inset = matSize * 0.5 - 0.5 - abs( at - matMiddle );
  float printed = step( 0.0, min( inset.x, inset.y ) + 0.012 );
  float grid = max( matLine( at, 1.0, 0.014 ) * 0.5, matLine( at, 5.0, 0.034 ) * 0.75 );
  diffuseColor.rgb = mix( diffuseColor.rgb, matInk, grid * printed * 0.55 );
}
`
