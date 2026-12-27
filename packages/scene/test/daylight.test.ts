import { describe, expect, it } from 'vitest'
import { VIEW_ANGLES } from '../src/camera/rig.ts'
import { type Daylight, daylightAt } from '../src/light/daylight.ts'

const hours = Array.from({ length: 24 * 12 + 1 }, (_, i) => i / 12)
const brightness = ({ key, sky }: Daylight) =>
  key.intensity * Math.sin(key.elevation) + sky.intensity * sky.horizon[1]
const warmth = ([r, , b]: readonly [number, number, number]) => r / b

describe('daylightAt', () => {
  it('is bright at noon and dim, but not black, at midnight', () => {
    expect(brightness(daylightAt(12))).toBeGreaterThan(5 * brightness(daylightAt(0)))
    expect(brightness(daylightAt(0))).toBeGreaterThan(0)
  })

  it('is warmer at the ends of the day than in the middle, and cold at night', () => {
    const noon = warmth(daylightAt(12.5).key.color)
    expect(warmth(daylightAt(7.5).key.color)).toBeGreaterThan(noon * 1.2)
    expect(warmth(daylightAt(19.3).key.color)).toBeGreaterThan(noon * 1.2)
    expect(warmth(daylightAt(1).key.color)).toBeLessThan(1)
  })

  it('has the lamps on at night and off in office hours', () => {
    for (const hour of [21, 23, 0, 3, 6]) expect(daylightAt(hour).lamps, `${hour}`).toBe(1)
    for (const hour of [9, 12, 15, 17]) expect(daylightAt(hour).lamps, `${hour}`).toBe(0)
    expect(daylightAt(19.5).lamps).toBeGreaterThan(0)
  })

  it('goes round the clock without a jump that could be seen', () => {
    for (const [i, hour] of hours.entries()) {
      const [now, next] = [daylightAt(hour), daylightAt(hours[i + 1] ?? 0)]
      expect(Math.abs(brightness(next) - brightness(now)), `${hour}`).toBeLessThan(0.35)
      // The sun and the moon change places when neither of them gives light.
      const turn = Math.abs(next.key.azimuth - now.key.azimuth)
      if (turn > 0.2) expect(Math.min(now.key.intensity, next.key.intensity)).toBeLessThan(0.02)
    }
    expect(daylightAt(24)).toEqual(daylightAt(0))
  })

  it('never shines from below, nor so low that a wall darkens the whole office', () => {
    for (const hour of hours) {
      const { key } = daylightAt(hour)
      if (key.intensity > 0.02) expect(key.elevation, `${hour}`).toBeGreaterThan(0.3)
    }
  })

  it('never comes from the side of the camera, which would flatten the model', () => {
    for (const hour of hours) {
      const { azimuth, intensity } = daylightAt(hour).key
      const aside = Math.cos(azimuth - VIEW_ANGLES.isometric.azimuth)
      if (intensity > 0.02) expect(aside, `${hour}`).toBeLessThan(0.25)
    }
  })
})
