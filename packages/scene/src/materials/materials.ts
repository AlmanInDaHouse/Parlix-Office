import { Color, DoubleSide, MeshStandardMaterial, type MeshStandardMaterialParameters } from 'three'
import { litBy, type OfficeLight } from '../light/shading.ts'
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
    oak: make({ map: textures.oak, color: '#f6ead0', roughness: 0.52 }),
    walnut: make({ map: textures.walnut, color: '#a07860', roughness: 0.46 }),
    maple: make({ map: textures.maple, color: '#e6ddcb', roughness: 0.6 }),
    metal: make({ color: '#b9bcbd', roughness: 0.34, metalness: 0.92 }),
    steel: make({ color: '#3a3e40', roughness: 0.42, metalness: 0.55 }),
    /** Painted boards and plastics. Takes the colour of each piece. */
    lacquer: make({ color: '#ffffff', roughness: 0.48 }),
    dark: make({ color: '#26292b', roughness: 0.5 }),
    fabric: make({
      color: new Color(1.5, 1.5, 1.5),
      map: textures.linen,
      normalMap: textures.linenNormal,
      roughness: 0.98,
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
      color: '#8fc2b4',
      roughness: 0.2,
      emissive: '#5d9c8c',
      emissiveIntensity: 0.25,
    }),
  }
}

export function disposeMaterials(materials: Materials) {
  for (const material of Object.values(materials)) material.dispose()
}
