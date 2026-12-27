import { type Material, MeshBasicMaterial, MeshStandardMaterial, ShaderMaterial } from 'three'
import { litBy, type OfficeLight } from '../light/shading.ts'

export type Role = 'cloth' | 'skin' | 'shell' | 'metal' | 'glow' | 'contact'
export type FigureMaterials = Record<Role, Material>

/** All of them are white: each part of each figure brings its own colour. */
export function createFigureMaterials(light: OfficeLight): FigureMaterials {
  return {
    cloth: litBy(light, new MeshStandardMaterial({ roughness: 0.86 })),
    skin: litBy(light, new MeshStandardMaterial({ roughness: 0.62 })),
    shell: litBy(light, new MeshStandardMaterial({ roughness: 0.4 })),
    metal: litBy(light, new MeshStandardMaterial({ roughness: 0.32, metalness: 0.65 })),
    // It says something, so it has to be read the same by day and by night.
    glow: new MeshBasicMaterial({ toneMapped: false }),
    contact: new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec2 vAt;
        void main() {
          vAt = position.xz;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4( position, 1.0 );
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vAt;
        void main() {
          float near = max( 0.0, 1.0 - length( vAt ) );
          gl_FragColor = vec4( 0.0, 0.0, 0.0, 0.42 * near * sqrt( near ) );
        }
      `,
    }),
  }
}
