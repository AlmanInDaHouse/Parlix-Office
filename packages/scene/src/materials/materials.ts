import { Color, MeshStandardMaterial, type MeshStandardMaterialParameters } from 'three'
import { litBy, type OfficeLight, type ShadingOptions } from '../light/shading.ts'
import { drawing, picture, repeating } from './mipmaps.ts'
import type { Textures } from './textures.ts'

/**
 * Everything in the office is made of one of these. Few and shared: that is what makes all the furniture
 * look like one model, and what lets hundreds of pieces be drawn in a few calls.
 */
export type Materials = ReturnType<typeof createMaterials>
export type MaterialName = keyof Materials

/** What is behind them is seen: they are drawn after everything else, and they cast no shadow. */
export const SEE_THROUGH: ReadonlySet<MaterialName> = new Set(['glass', 'water', 'perforated'])

export function createMaterials(light: OfficeLight, textures: Textures) {
  const make = (parameters: MeshStandardMaterialParameters, options?: ShadingOptions) =>
    litBy(light, new MeshStandardMaterial(parameters), options)
  const dressed = (parameters: MeshStandardMaterialParameters) =>
    make({ ...parameters, vertexColors: true }, { isDressed: true })
  return {
    /** Everything of a plain colour, whatever it is: see `PAINTS`. */
    paint: dressed({ roughness: 1, metalness: 1 }),
    // The photograph is reddish: this takes it back to the grey of raw oak.
    oak: dressed({ map: textures.oak, color: new Color(0.9, 0.93, 0.9), roughness: 0.52 }),
    walnut: dressed({ map: textures.walnut, color: '#a07860', roughness: 0.46 }),
    maple: dressed({ map: textures.maple, color: '#e6ddcb', roughness: 0.6 }),
    fabric: dressed({
      // The inverse of the average of the photograph, so that a tint looks like the colour it says.
      color: new Color(3.18, 3.42, 3.13),
      map: textures.linen,
      normalMap: textures.linenNormal,
      roughness: 0.98,
    }),
    /** Sheet metal full of holes: from far away, a veil over what is behind. */
    perforated: make({
      color: '#4a5154',
      map: holes(),
      roughness: 0.5,
      metalness: 0.4,
      transparent: true,
      depthWrite: false,
    }),
    screen: make({
      color: '#0d1214',
      roughness: 0.22,
      emissive: '#ffffff',
      emissiveMap: screenPicture(),
      emissiveIntensity: 0.5,
    }),
    water: make({
      color: '#a9cfe0',
      roughness: 0.08,
      transparent: true,
      opacity: 0.55,
    }),
    glass: make({
      color: '#c9dedb',
      roughness: 0.04,
      metalness: 0,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
      envMapIntensity: 1.35,
    }),
  }
}

export function disposeMaterials(materials: Materials) {
  materials.screen.emissiveMap?.dispose()
  materials.perforated.map?.dispose()
  for (const material of Object.values(materials)) material.dispose()
}

/** Round holes in staggered rows, two centimetres apart. */
function holes() {
  const { canvas, context } = drawing(128, 128)
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, 128, 128)
  context.globalCompositeOperation = 'destination-out'
  for (let row = 0; row < 4; row++) {
    for (let column = 0; column <= 4; column++) {
      context.beginPath()
      context.arc(column * 32 + (row % 2) * 16, row * 32 + 16, 12, 0, 2 * Math.PI)
      context.fill()
    }
  }
  return repeating(canvas, 0.08)
}

/** Something that looks like work from far away and says nothing from close up. */
function screenPicture() {
  const { canvas, context } = drawing(256, 160)
  const paint = (color: string, ...area: [number, number, number, number]) => {
    context.fillStyle = color
    context.fillRect(...area)
  }
  paint('#dfe8ea', 0, 0, 256, 160)
  paint('#2f4c55', 0, 0, 256, 12)
  paint('#b9c9cd', 0, 12, 52, 148)
  for (let i = 0; i < 7; i++) paint(i === 1 ? '#3b7f77' : '#8ea5aa', 8, 24 + i * 16, 36, 5)
  for (let i = 0; i < 8; i++) paint('#7d9398', 66, 28 + i * 14, 70 + ((i * 53) % 46), 4)
  paint('#f6fafa', 190, 26, 54, 60)
  for (let i = 0; i < 5; i++)
    paint('#4f9a8d', 197 + i * 9, 78 - ((i * 37) % 34) - 8, 6, ((i * 37) % 34) + 8)
  paint('#f6fafa', 190, 96, 54, 50)
  return picture(canvas)
}
