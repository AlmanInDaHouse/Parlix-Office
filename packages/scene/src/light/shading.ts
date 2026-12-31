import {
  Color,
  type Data3DTexture,
  type DataTexture,
  FrontSide,
  type IUniform,
  type MeshStandardMaterial,
  ShaderChunk,
  type Texture,
  Vector2,
  Vector3,
  Vector4,
} from 'three'
import { GLOWS } from '../materials/paints.ts'

/**
 * What every surface of the model knows about light besides the sun: how much sky it sees and which
 * lamps reach it. Both are looked up in maps that are drawn once, when the office changes, so they
 * cost one read per pixel however many walls, tables and lamps there are.
 */
export interface OfficeLight {
  uniforms: {
    officeSky: IUniform<Data3DTexture | null>
    /** Corner and size of the volume, in metres. Its height goes by layers: see SkyVolume. */
    officeSkyMin: IUniform<Vector3>
    officeSkySize: IUniform<Vector3>
    officeSkyCell: IUniform<Vector3>
    officeSkyLayers: IUniform<Vector4>
    officeSkyAmount: IUniform<number>
    officeLamps: IUniform<Texture | DataTexture | null>
    officeLampsMin: IUniform<Vector2>
    officeLampsSize: IUniform<Vector2>
    officeLampsAmount: IUniform<number>
    /** Tangent of the angle the sun fills: the higher, the softer the shadows. */
    officeSunSpread: IUniform<number>
    officeBounce: IUniform<Color>
    /** What shines by itself, in the order of `GLOWS`. The first one is nothing: most things do not. */
    officeGlows: IUniform<Color[]>
  }
}

export function createOfficeLight(): OfficeLight {
  return {
    uniforms: {
      officeSky: { value: null },
      officeSkyMin: { value: new Vector3() },
      officeSkySize: { value: new Vector3(1, 1, 1) },
      officeSkyCell: { value: new Vector3(1, 1, 1) },
      officeSkyLayers: { value: new Vector4(1, 0, 1, 0) },
      officeSkyAmount: { value: 0 },
      officeLamps: { value: null },
      officeLampsMin: { value: new Vector2() },
      officeLampsSize: { value: new Vector2(1, 1) },
      officeLampsAmount: { value: 0 },
      officeSunSpread: { value: 0.1 },
      officeBounce: { value: new Color(1, 1, 1) },
      officeGlows: { value: ['none', ...GLOWS].map(() => new Color(0, 0, 0)) },
    },
  }
}

const VERTEX_DECLARATIONS = /* glsl */ `
varying vec3 vOfficePosition;
`
const VERTEX_POSITION = /* glsl */ `
vec4 officePosition = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  officePosition = batchingMatrix * officePosition;
#endif
#ifdef USE_INSTANCING
  officePosition = instanceMatrix * officePosition;
#endif
vOfficePosition = ( modelMatrix * officePosition ).xyz;
`

const DRESSED_VERTEX_DECLARATIONS = /* glsl */ `
attribute vec4 finish; // roughness, metalness, how much it takes of the colour of its piece, glow
uniform vec3 officeGlows[ ${GLOWS.length + 1} ];
varying vec2 vOfficeFinish;
varying vec3 vOfficeGlow;
`
const DRESSED_VERTEX_COLOR = /* glsl */ `
vColor = vec4( color, 1.0 );
#ifdef USE_INSTANCING_COLOR
  // A piece without a colour of its own says so with a negative one.
  if ( finish.z > 0.0 && instanceColor.r >= 0.0 ) vColor.rgb = instanceColor.rgb * finish.z;
#endif
vOfficeFinish = finish.xy;
vOfficeGlow = officeGlows[ int( finish.w * 255.0 + 0.5 ) ];
`
const DRESSED_FRAGMENT_DECLARATIONS = /* glsl */ `
varying vec2 vOfficeFinish;
varying vec3 vOfficeGlow;
`

const FRAGMENT_DECLARATIONS = /* glsl */ `
varying vec3 vOfficePosition;
uniform highp sampler3D officeSky;
uniform vec3 officeSkyMin;
uniform vec3 officeSkySize;
uniform vec3 officeSkyCell;
uniform vec4 officeSkyLayers; // count, first height, height of each, height of the table
uniform float officeSkyAmount;
uniform sampler2D officeLamps;
uniform vec2 officeLampsMin;
uniform vec2 officeLampsSize;
uniform float officeLampsAmount;
uniform float officeSunSpread;
uniform vec3 officeBounce;

// How open the sky is around a point: direction in rgb, amount in a.
vec4 officeSkyAt( vec3 point ) {
  float layer = point.y < -0.02 ? 0.5 : max( 1.5, 1.5 + ( point.y - officeSkyLayers.y ) / officeSkyLayers.z );
  vec3 at = vec3(
    ( point.xz - officeSkyMin.xz ) / officeSkySize.xz,
    min( layer, officeSkyLayers.x - 0.5 ) / officeSkyLayers.x
  );
  vec4 sky = texture( officeSky, at );
  // Outside the volume there is nothing that covers the sky.
  vec2 border = min( at.xy, 1.0 - at.xy ) * officeSkySize.xz;
  float inside = smoothstep( 0.0, 0.8, min( border.x, border.y ) ) * officeSkyAmount;
  return mix( vec4( 0.0, 0.5, 0.0, 1.0 ), sky, inside );
}
float officeOpenness( vec4 sky, vec3 direction ) {
  float free = 0.5 + 0.5 * direction.y;
  float open = clamp( ( 0.5 * sky.a + dot( sky.rgb, direction ) + 0.06 ) / ( free + 0.06 ), 0.0, 1.0 );
  return open * sqrt( open );
}
// Light that is lost in a corner comes back in part, coloured by the surfaces around it.
vec3 officeOcclusion( float openness, vec3 albedo ) {
  vec3 a = 2.0404 * albedo - 0.3324;
  vec3 b = -4.7951 * albedo + 0.6417;
  vec3 c = 2.7552 * albedo + 0.6903;
  return max( vec3( openness ), ( ( openness * a + b ) * openness + c ) * openness );
}
`

const FRAGMENT_LIGHT = /* glsl */ `
{
  vec3 officeNormal = transformNormalByInverseViewMatrix( normal, viewMatrix );
  vec4 sky = officeSkyAt( vOfficePosition + officeNormal * officeSkyCell );
  float openness = officeOpenness( sky, officeNormal );
  reflectedLight.indirectDiffuse *= officeOcclusion( openness, material.diffuseColor );
  vec3 officeMirror = transformNormalByInverseViewMatrix(
    reflect( - geometryViewDir, normal ), viewMatrix );
  reflectedLight.indirectSpecular *= officeOpenness( sky, officeMirror );

  vec2 lampAt = ( vOfficePosition.xz + officeNormal.xz * 0.1 - officeLampsMin ) / officeLampsSize;
  vec4 lamp = texture2D( officeLamps, lampAt );
  // What stands on a table lights the table, and not the floor that is under it.
  lamp.rgb *= 1.0 - lamp.a * ( 1.0 - smoothstep( 0.15, 0.38, vOfficePosition.y ) );
  // Lamps hang above the cut: tops get their light in full, sides at an angle, corners less of it.
  float facing = ( 0.62 + 0.38 * officeNormal.y ) * mix( 0.25, 1.0, openness );
  reflectedLight.indirectDiffuse +=
    lamp.rgb * ( officeLampsAmount * facing ) * BRDF_Lambert( material.diffuseColor );
}
`

/**
 * Three's soft shadow has the same blur everywhere. Under a soft sun, a shadow is sharp where the
 * object touches the floor and opens up as it moves away: that is what gives a model its scale. Each
 * sample follows one ray towards a point of the sun and checks whether something crosses it.
 */
const SOFT_SHADOW = /* glsl */ `
// With explicit gradients the driver reads the map as it is; without them, Direct3D evaluates both
// sides of every branch below just in case it needs a smaller copy of a map that has none.
float officeSunStep( sampler2DShadow shadowMap, vec3 at, vec2 spread, float meters ) {
  return textureGrad(
    shadowMap, vec3( at.xy + spread * meters, at.z - meters * OFFICE_DEPTH ), vec2( 0.0 ), vec2( 0.0 ) );
}
float officeSunRay( sampler2DShadow shadowMap, vec3 at, vec2 spread ) {
  float lit = min(
    officeSunStep( shadowMap, at, spread, 0.03 ), officeSunStep( shadowMap, at, spread, 0.2 ) );
  return min( lit, min(
    officeSunStep( shadowMap, at, spread, 0.7 ), officeSunStep( shadowMap, at, spread, 1.8 ) ) );
}
float officeShadow( float facing, sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
  // What looks away from the sun gets nothing from it: whatever is in between does not matter.
  if ( facing <= 0.0 ) return 1.0;
  vec3 at = shadowCoord.xyz / shadowCoord.w;
  at.z += shadowBias;
  if ( any( lessThan( at, vec3( 0.0 ) ) ) || any( greaterThan( at, vec3( 1.0 ) ) ) ) return 1.0;
  float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;
  // \`shadowRadius\` carries how much of the map one metre takes.
  float spread = officeSunSpread * shadowRadius;
  float lit = 0.0;
  // Four rays along the edge of the sun settle most pixels: in full light or in full shadow.
  for ( int i = 0; i < 4; i ++ ) {
    float turn = phi + float( i ) * 1.5707963;
    lit += officeSunRay( shadowMap, at, vec2( cos( turn ), sin( turn ) ) * spread );
  }
  if ( lit > 0.0 && lit < 4.0 ) {
    for ( int i = 0; i < OFFICE_SHADOW_RAYS; i ++ ) {
      lit += officeSunRay( shadowMap, at, vogelDiskSample( i, OFFICE_SHADOW_RAYS, phi ) * spread );
    }
    lit /= float( OFFICE_SHADOW_RAYS + 4 );
  } else {
    lit *= 0.25;
  }
  return mix( 1.0, lit, shadowIntensity );
}
`

/** How deep the sun camera sees, in metres. The shader needs it to turn metres into depth. */
export const SUN_DEPTH_METERS = 60

/** Three's chunk with its directional filter replaced by the one above. */
function shadowChunk(rays: number) {
  const chunk = ShaderChunk.shadowmap_pars_fragment
  const start = chunk.indexOf('float getShadow( sampler2DShadow')
  const end = chunk.indexOf('#elif defined( SHADOWMAP_TYPE_VSM )', start)
  if (start < 0 || end < 0) throw new Error('Three ha cambiado sus sombras: revisa shading.ts')
  return [
    `#define OFFICE_DEPTH ${(1 / SUN_DEPTH_METERS).toFixed(8)}`,
    `#define OFFICE_SHADOW_RAYS ${rays}`,
    chunk.slice(0, start) + SOFT_SHADOW + chunk.slice(end),
  ].join('\n')
}

/** Three's chunk that adds up the lights, telling the filter above which way the surface looks. */
function lightsChunk() {
  const call = 'getShadow( directionalShadowMap[ i ],'
  const chunk = ShaderChunk.lights_fragment_begin
  if (!chunk.includes(call)) throw new Error('Three ha cambiado sus luces: revisa shading.ts')
  const facing = 'dot( geometryNormal, directLight.direction )'
  return chunk.replace(call, `officeShadow( ${facing}, directionalShadowMap[ i ],`)
}

export interface ShadingOptions {
  /** Rays per pixel in the edge of a shadow. */
  shadowRays?: number
  /** Its bodies say of each corner what it is made of (see `dress`), so one material is enough. */
  isDressed?: boolean
  /** Something printed on the surface: GLSL that changes `diffuseColor`. */
  paint?: {
    name: string
    uniforms: Record<string, IUniform>
    declarations: string
    color: string
  }
}

/** Makes a shader read what each corner is made of. The material multiplies it by what it has. */
function dressShader(shader: { vertexShader: string; fragmentShader: string }) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${DRESSED_VERTEX_DECLARATIONS}`)
    .replace('#include <color_vertex>', DRESSED_VERTEX_COLOR)
  const after = (chunk: string, code: string) => {
    shader.fragmentShader = shader.fragmentShader.replace(chunk, `${chunk}\n${code}`)
  }
  after('#include <common>', DRESSED_FRAGMENT_DECLARATIONS)
  after('#include <roughnessmap_fragment>', 'roughnessFactor *= vOfficeFinish.x;')
  after('#include <metalnessmap_fragment>', 'metalnessFactor *= vOfficeFinish.y;')
  after('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vOfficeGlow;')
}

/** Teaches a material to use the light of the office. Returns the same material. */
export function litBy<M extends MeshStandardMaterial>(
  light: OfficeLight,
  material: M,
  { shadowRays = 8, isDressed = false, paint }: ShadingOptions = {},
): M {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, light.uniforms, paint?.uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_DECLARATIONS}`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>\n${VERTEX_POSITION}`)
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\n${FRAGMENT_DECLARATIONS}\n${paint?.declarations ?? ''}`,
      )
      .replace('#include <color_fragment>', `#include <color_fragment>\n${paint?.color ?? ''}`)
      .replace('#include <shadowmap_pars_fragment>', shadowChunk(shadowRays))
      .replace('#include <lights_fragment_begin>', lightsChunk())
      .replace('#include <aomap_fragment>', FRAGMENT_LIGHT)
    if (isDressed) dressShader(shader)
  }
  // Three fills the shadow map with the far side of each object, which lets a thread of light through
  // where a wall meets the floor. The rays above already start away from the surface.
  material.shadowSide = FrontSide
  material.customProgramCacheKey = () =>
    `office-light:${shadowRays}:${isDressed}:${paint?.name ?? ''}`
  return material
}
