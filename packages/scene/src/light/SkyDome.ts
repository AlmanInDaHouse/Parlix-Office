import {
  BackSide,
  Mesh,
  PMREMGenerator,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  type Texture,
  Vector3,
  type WebGLCubeRenderTarget,
  type WebGLRenderer,
} from 'three'
import type { Daylight } from './daylight.ts'

/**
 * The surroundings of the model, painted by code instead of downloaded: a sky, the light that comes
 * back from the table and two big studio lamps, which are what glass and metal have to reflect.
 */
export class SkyDome {
  readonly #generator: PMREMGenerator
  readonly #scene = new Scene()
  readonly #colors = {
    zenith: { value: new Vector3() },
    horizon: { value: new Vector3() },
    ground: { value: new Vector3() },
    glow: { value: new Vector3() },
    towards: { value: new Vector3() },
  }
  readonly #dome = new Mesh(
    new SphereGeometry(10, 48, 24),
    new ShaderMaterial({
      side: BackSide,
      depthWrite: false,
      toneMapped: false,
      uniforms: this.#colors,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
    }),
  )
  #target: WebGLCubeRenderTarget | null = null

  constructor(renderer: WebGLRenderer) {
    this.#generator = new PMREMGenerator(renderer)
    this.#scene.add(this.#dome)
  }

  /** Paints the sky of that moment and returns it ready to light the scene. */
  paint({ sky, key }: Daylight): Texture {
    this.#colors.zenith.value.fromArray(sky.zenith)
    this.#colors.horizon.value.fromArray(sky.horizon)
    this.#colors.ground.value.fromArray(sky.ground)
    this.#colors.glow.value.fromArray(key.color).multiplyScalar(key.intensity * 0.22)
    this.#colors.towards.value.set(...towards(key))
    const previous = this.#target
    this.#target = this.#generator.fromScene(this.#scene, 0.05, 0.1, 50)
    previous?.dispose()
    return this.#target.texture
  }

  dispose() {
    this.#target?.dispose()
    this.#generator.dispose()
    this.#dome.geometry.dispose()
    this.#dome.material.dispose()
  }
}

/** The direction something comes from, as a unit vector. */
export function towards({
  azimuth,
  elevation,
}: {
  azimuth: number
  elevation: number
}): [number, number, number] {
  const flat = Math.cos(elevation)
  return [flat * Math.sin(azimuth), Math.sin(elevation), flat * Math.cos(azimuth)]
}

const VERTEX = /* glsl */ `
varying vec3 vDirection;
void main() {
  vDirection = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`

const FRAGMENT = /* glsl */ `
varying vec3 vDirection;
uniform vec3 zenith;
uniform vec3 horizon;
uniform vec3 ground;
uniform vec3 glow;
uniform vec3 towards;
// A soft box: a bright rectangle with blurred edges, as in a photographer's studio.
float lamp( vec3 direction, vec3 at, vec2 size ) {
  vec3 side = normalize( cross( vec3( 0.0, 1.0, 0.0 ), at ) );
  vec3 up = cross( at, side );
  float ahead = dot( direction, at );
  vec2 flat2 = vec2( dot( direction, side ), dot( direction, up ) ) / max( ahead, 1e-3 );
  vec2 edge = smoothstep( size, size * 0.7, abs( flat2 ) );
  return ahead > 0.0 ? edge.x * edge.y : 0.0;
}
void main() {
  vec3 direction = normalize( vDirection );
  float up = direction.y;
  vec3 sky = mix( horizon, zenith, pow( clamp( up, 0.0, 1.0 ), 0.55 ) );
  vec3 color = mix( ground, sky, smoothstep( -0.06, 0.08, up ) );
  color += glow * pow( max( dot( direction, towards ), 0.0 ), 3.0 );
  color += sky * 1.6 * lamp( direction, normalize( vec3( -0.85, 0.75, -0.2 ) ), vec2( 0.55, 0.3 ) );
  color += sky * 1.2 * lamp( direction, normalize( vec3( 0.2, 0.7, -0.95 ) ), vec2( 0.5, 0.28 ) );
  gl_FragColor = vec4( color, 1.0 );
}
`
