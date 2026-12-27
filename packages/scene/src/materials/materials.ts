import { Color, DoubleSide, MeshStandardMaterial, type MeshStandardMaterialParameters } from 'three'
import { litBy, type OfficeLight } from '../light/shading.ts'
import { drawing, picture, repeating } from './mipmaps.ts'
import type { Textures } from './textures.ts'

/**
 * Everything in the office is made of one of these. Few and shared: that is what makes furniture from
 * different places look like one model, and what lets hundreds of pieces be drawn in a few calls.
 */
export type Materials = ReturnType<typeof createMaterials>
export type MaterialName = keyof Materials

export function createMaterials(light: OfficeLight, textures: Textures) {
  const make = (parameters: MeshStandardMaterialParameters) =>
    litBy(light, new MeshStandardMaterial(parameters))
  return {
    plaster: make({ color: '#e9e7e1', roughness: 0.94 }),
    brick: make({ color: '#b98a72', roughness: 0.96 }),
    /** The section of a wall, as in a plan: what the saw has gone through is dark. */
    cut: make({ color: '#3c423f', roughness: 0.9 }),
    // The photograph is reddish: this takes it back to the grey of raw oak.
    oak: make({ map: textures.oak, color: new Color(0.9, 0.93, 0.9), roughness: 0.52 }),
    walnut: make({ map: textures.walnut, color: '#a07860', roughness: 0.46 }),
    maple: make({ map: textures.maple, color: '#e6ddcb', roughness: 0.6 }),
    metal: make({ color: '#b9bcbd', roughness: 0.34, metalness: 0.92 }),
    steel: make({ color: '#3a3e40', roughness: 0.42, metalness: 0.55 }),
    /** Sheet metal full of holes: from far away, a veil over what is behind. */
    perforated: make({
      color: '#4a5154',
      map: holes(),
      roughness: 0.5,
      metalness: 0.4,
      transparent: true,
      depthWrite: false,
    }),
    /** Painted boards and plastics. Takes the colour of each piece. */
    lacquer: make({ color: '#ffffff', roughness: 0.48 }),
    dark: make({ color: '#26292b', roughness: 0.5 }),
    fabric: make({
      // The inverse of the average of the photograph, so that a tint looks like the colour it says.
      color: new Color(3.18, 3.42, 3.13),
      map: textures.linen,
      normalMap: textures.linenNormal,
      roughness: 0.98,
    }),
    stone: make({ color: '#5a5d5c', roughness: 0.34 }),
    /** Gives light at night: the head of a lamp. */
    lampshade: make({
      color: '#efe7d8',
      roughness: 0.8,
      emissive: '#ffc98a',
      emissiveIntensity: 0,
    }),
    /** Pilot lights: always on, and at night they stand out. */
    light: make({ color: '#1d2a26', roughness: 0.4, emissive: '#7fe3bd', emissiveIntensity: 1.4 }),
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
    leaf: make({ color: '#ffffff', roughness: 0.7, side: DoubleSide }),
    glass: make({
      color: '#c9dedb',
      roughness: 0.04,
      metalness: 0,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
      envMapIntensity: 1.35,
    }),
    /** The edge of a sheet of glass, where it looks green. */
    glassEdge: make({
      color: '#9dc4b9',
      roughness: 0.2,
      emissive: '#5d9c8c',
      emissiveIntensity: 0.1,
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
