import {
  AddEquation,
  ClampToEdgeWrapping,
  CustomBlending,
  DepthFormat,
  DepthTexture,
  DoubleSide,
  HalfFloatType,
  LessEqualCompare,
  LinearFilter,
  MathUtils,
  Matrix4,
  MeshBasicMaterial,
  NearestFilter,
  NoBlending,
  OneFactor,
  OrthographicCamera,
  RGBAFormat,
  type Scene,
  ShaderMaterial,
  UnsignedIntType,
  Vector2,
  Vector3,
  WebGL3DRenderTarget,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import type { WorldBounds } from '../geometry/world.ts'
import type { OfficeLight } from './shading.ts'

/** Meshes in this layer do not move: they are the ones that cover the sky of the others. */
export const STATIC_LAYER = 1

const DIRECTIONS = 112
const DEPTH_SIZE = 1024
/** Room around the building, so that its own shadow on the table fades before the volume ends. */
const MARGIN = 2.4
const MIN_CELL = 0.12
const MAX_CELLS = 256
/**
 * Heights of the layers over the floor. There is one more, just over the table. The last one goes over
 * the tallest piece: under its roof, it would leave the roof as dark as its inside.
 */
export const LAYER = { count: 17, first: 0.07, step: 0.135 }

/**
 * Ambient occlusion for something that hardly ever changes. The office is photographed from a hundred
 * points of the sky, and each cell of a coarse volume remembers from how many it was seen and in which
 * direction. After that, a surface reads its own light with one lookup, without noise and without
 * paying for it again in every frame, as a screen-space effect would do.
 */
export class SkyVolume {
  #light: OfficeLight
  #volume: WebGL3DRenderTarget | null = null

  constructor(light: OfficeLight) {
    this.#light = light
  }

  /** `tableY` is the height of the surface the model stands on, below the floor. */
  bake(renderer: WebGLRenderer, scene: Scene, bounds: WorldBounds, tableY: number) {
    const size = new Vector3(bounds.width + 2 * MARGIN, 0, bounds.depth + 2 * MARGIN)
    const cell = Math.max(MIN_CELL, Math.max(size.x, size.z) / MAX_CELLS)
    const [columns, rows] = [Math.ceil(size.x / cell), Math.ceil(size.z / cell)]
    size.set(columns * cell, LAYER.first + LAYER.step * (LAYER.count - 1), rows * cell)
    const min = new Vector3(bounds.center[0] - size.x / 2, tableY, bounds.center[1] - size.z / 2)
    const layers = LAYER.count + 1
    const across = Math.ceil(Math.sqrt((layers * rows) / columns))
    const down = Math.ceil(layers / across)

    const depth = new WebGLRenderTarget(DEPTH_SIZE, DEPTH_SIZE, { generateMipmaps: false })
    depth.depthTexture = new DepthTexture(DEPTH_SIZE, DEPTH_SIZE, UnsignedIntType)
    depth.depthTexture.format = DepthFormat
    depth.depthTexture.compareFunction = LessEqualCompare
    depth.depthTexture.minFilter = LinearFilter
    depth.depthTexture.magFilter = LinearFilter
    const atlas = new WebGLRenderTarget(columns * across, rows * down, {
      type: HalfFloatType,
      format: RGBAFormat,
      minFilter: NearestFilter,
      magFilter: NearestFilter,
      generateMipmaps: false,
      depthBuffer: false,
    })
    const volume = new WebGL3DRenderTarget(columns, rows, layers, {
      type: HalfFloatType,
      format: RGBAFormat,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      wrapS: ClampToEdgeWrapping,
      wrapT: ClampToEdgeWrapping,
      generateMipmaps: false,
      depthBuffer: false,
    })

    const shape = {
      cells: { value: new Vector3(columns, rows, layers) },
      grid: { value: new Vector2(across, down) },
    }
    const view = {
      toSky: { value: new Matrix4() },
      towards: { value: new Vector3() },
      bias: { value: 0 },
    }
    const gather = new ShaderMaterial({
      uniforms: {
        ...shape,
        ...view,
        depthMap: { value: depth.depthTexture },
        share: { value: 1 / DIRECTIONS },
        corner: { value: min },
        cell: { value: cell },
        layer: { value: new Vector3(LAYER.first, LAYER.step, tableY + 0.07) },
      },
      vertexShader: FULL_SCREEN,
      fragmentShader: GATHER,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneFactor,
    })
    const sheet = { value: 0 }
    const store = new ShaderMaterial({
      uniforms: { ...shape, atlas: { value: atlas.texture }, layer: sheet },
      vertexShader: FULL_SCREEN,
      fragmentShader: STORE,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
    })
    const quad = new FullScreenQuad(gather)
    const solid = new MeshBasicMaterial({ colorWrite: false, side: DoubleSide })

    // Everything that is touched here goes back to how it was: this runs between two frames.
    const before = {
      target: renderer.getRenderTarget(),
      autoClear: renderer.autoClear,
      shadows: renderer.shadowMap.enabled,
      override: scene.overrideMaterial,
      background: scene.background,
    }
    renderer.shadowMap.enabled = false
    scene.background = null

    renderer.setRenderTarget(atlas)
    renderer.autoClear = false
    renderer.setClearColor(0x000000, 0)
    renderer.clear()

    const camera = new OrthographicCamera()
    camera.layers.set(STATIC_LAYER)
    const box = cornersOf(min, size, tableY)
    for (let i = 0; i < DIRECTIONS; i++) {
      const towards = directionOf(i)
      aim(camera, towards, box)
      scene.overrideMaterial = solid
      renderer.setRenderTarget(depth)
      renderer.clear()
      renderer.render(scene, camera)
      scene.overrideMaterial = null

      view.towards.value.copy(towards)
      view.bias.value = 0.02 / (camera.far - camera.near)
      view.toSky.value
        .copy(TO_TEXTURE)
        .multiply(camera.projectionMatrix)
        .multiply(camera.matrixWorldInverse)
      renderer.setRenderTarget(atlas)
      quad.render(renderer)
    }

    quad.material = store
    for (let layer = 0; layer < layers; layer++) {
      sheet.value = layer
      renderer.setRenderTarget(volume, layer)
      quad.render(renderer)
    }

    renderer.setRenderTarget(before.target)
    renderer.autoClear = before.autoClear
    renderer.shadowMap.enabled = before.shadows
    scene.overrideMaterial = before.override
    scene.background = before.background
    quad.dispose()
    for (const trash of [gather, store, solid, depth.depthTexture, depth, atlas]) trash.dispose()
    this.#volume?.dispose()
    this.#volume = volume

    const { uniforms } = this.#light
    uniforms.officeSky.value = volume.texture
    uniforms.officeSkyMin.value.copy(min)
    uniforms.officeSkySize.value.copy(size)
    uniforms.officeSkyCell.value.set(cell, LAYER.step, cell)
    uniforms.officeSkyLayers.value.set(layers, LAYER.first, LAYER.step, tableY)
    uniforms.officeSkyAmount.value = 1
  }

  dispose() {
    this.#volume?.dispose()
    this.#volume = null
    this.#light.uniforms.officeSky.value = null
    this.#light.uniforms.officeSkyAmount.value = 0
  }
}

const TO_TEXTURE = new Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))

/** Points spread evenly over the half of the sphere that is above the table. */
function directionOf(index: number) {
  const y = 1 - (index + 0.5) / DIRECTIONS
  const radius = Math.sqrt(1 - y * y)
  const turn = index * GOLDEN_ANGLE
  return new Vector3(radius * Math.cos(turn), y, radius * Math.sin(turn))
}

function cornersOf(min: Vector3, size: Vector3, tableY: number) {
  return [0, 1].flatMap((i) =>
    [tableY - 0.05, 2.6].flatMap((y) =>
      [0, 1].map((k) => new Vector3(min.x + i * size.x, y, min.z + k * size.z)),
    ),
  )
}

/** Fits an orthographic camera that looks at the box from a direction. */
function aim(camera: OrthographicCamera, from: Vector3, box: readonly Vector3[]) {
  const center = box
    .reduce((sum, corner) => sum.add(corner), new Vector3())
    .divideScalar(box.length)
  camera.up.set(0, 1, 0)
  if (from.y > 0.999) camera.up.set(0, 0, -1)
  camera.position.copy(center).addScaledVector(from, 60)
  camera.lookAt(center)
  camera.updateMatrixWorld()
  const seen = box.map((corner) => corner.clone().applyMatrix4(camera.matrixWorldInverse))
  const [xs, ys, zs] = [seen.map((p) => p.x), seen.map((p) => p.y), seen.map((p) => p.z)]
  camera.left = Math.min(...xs)
  camera.right = Math.max(...xs)
  camera.bottom = Math.min(...ys)
  camera.top = Math.max(...ys)
  camera.near = MathUtils.clamp(-Math.max(...zs) - 0.1, 0.1, 1e3)
  camera.far = -Math.min(...zs) + 0.1
  camera.updateProjectionMatrix()
}

const FULL_SCREEN = /* glsl */ `
void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }
`

const GATHER = /* glsl */ `
uniform highp sampler2DShadow depthMap;
uniform mat4 toSky;
uniform vec3 towards;
uniform float share;
uniform vec3 corner;
uniform float cell;
uniform vec3 layer;
uniform vec3 cells;
uniform vec2 grid;
uniform float bias;
void main() {
  vec2 tile = floor( gl_FragCoord.xy / cells.xy );
  float index = tile.y * grid.x + tile.x;
  if ( index >= cells.z ) discard;
  vec2 at = gl_FragCoord.xy - tile * cells.xy;
  float height = index < 0.5 ? layer.z : layer.x + ( index - 1.0 ) * layer.y;
  vec4 seen = toSky * vec4( corner.x + at.x * cell, height, corner.z + at.y * cell, 1.0 );
  float open = texture( depthMap, vec3( seen.xy, seen.z - bias ) );
  gl_FragColor = vec4( towards, 1.0 ) * ( open * share );
}
`

/**
 * From the flat sheet to the volume. A cell inside a wall sees nothing, and reading near it would
 * draw a dirty line along the foot of the wall: it takes the light of its neighbours instead.
 */
const STORE = /* glsl */ `
uniform sampler2D atlas;
uniform float layer;
uniform vec3 cells;
uniform vec2 grid;
vec4 read( vec2 at, float index ) {
  vec2 tile = vec2( mod( index, grid.x ), floor( index / grid.x ) );
  return texelFetch( atlas, ivec2( tile * cells.xy + clamp( at, vec2( 0.0 ), cells.xy - 1.0 ) ), 0 );
}
void main() {
  vec2 at = floor( gl_FragCoord.xy );
  vec4 own = read( at, layer );
  if ( own.a < 0.012 ) {
    vec4 sum = vec4( 0.0 );
    float count = 0.0;
    for ( int x = -1; x <= 1; x ++ ) for ( int y = -1; y <= 1; y ++ ) {
      vec4 near = read( at + vec2( float( x ), float( y ) ), layer );
      if ( near.a >= 0.012 ) { sum += near; count += 1.0; }
    }
    if ( count > 0.0 ) own = sum / count;
  }
  gl_FragColor = own;
}
`
