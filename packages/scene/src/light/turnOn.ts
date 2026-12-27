import type { Materials } from '../materials/materials.ts'
import type { OfficeLight } from './shading.ts'

const SCREEN_BY_DAY = 0.62
const PILOT_BY_DAY = 1.4

/** The electric light: what lamps cast around them, and the glow of what gives light. */
export function turnOn(
  { uniforms }: OfficeLight,
  { lampshade, screen, light: pilot }: Pick<Materials, 'lampshade' | 'screen' | 'light'>,
  /** From 0, by day, to 1. */
  amount: number,
) {
  uniforms.officeLampsAmount.value = amount
  lampshade.emissiveIntensity = amount * 1.25
  screen.emissiveIntensity = SCREEN_BY_DAY + amount * 0.5
  pilot.emissiveIntensity = PILOT_BY_DAY + amount * 2
}
