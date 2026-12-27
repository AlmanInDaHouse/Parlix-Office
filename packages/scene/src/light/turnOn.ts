import { Color } from 'three'
import type { Materials } from '../materials/materials.ts'
import { GLOWS, type Glow } from '../materials/paints.ts'
import type { OfficeLight } from './shading.ts'

const SCREEN_BY_DAY = 0.62
const PILOT_BY_DAY = 1.4
const COLORS = {
  lamp: new Color('#ffc98a'),
  pilot: new Color('#7fe3bd'),
  edge: new Color('#5d9c8c'),
} satisfies Record<Glow, Color>

/** The electric light: what lamps cast around them, and the glow of what gives light. */
export function turnOn(
  { uniforms }: OfficeLight,
  { screen }: Pick<Materials, 'screen'>,
  /** From 0, by day, to 1. */
  amount: number,
) {
  uniforms.officeLampsAmount.value = amount
  screen.emissiveIntensity = SCREEN_BY_DAY + amount * 0.5
  const power: Record<Glow, number> = {
    lamp: amount * 1.25,
    pilot: PILOT_BY_DAY + amount * 2,
    edge: 0.1,
  }
  GLOWS.forEach((glow, index) => {
    uniforms.officeGlows.value[index + 1]?.copy(COLORS[glow]).multiplyScalar(power[glow])
  })
}
