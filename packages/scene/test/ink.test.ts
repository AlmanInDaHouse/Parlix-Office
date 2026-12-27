import { describe, expect, it } from 'vitest'
import { contrastOf, inkOn, SHADE, SUN, type Tone } from '../src/marks/ink.ts'

/** Average colour of each floor as the browser draws it. */
const FLOORS: Record<string, Tone> = {
  oak: [216, 171, 126],
  walnut: [120, 77, 54],
  concrete: [177, 175, 169],
  terrazzo: [212, 206, 195],
  tile: [225, 224, 219],
  'carpet-grey': [130, 133, 135],
  'carpet-blue': [97, 118, 140],
  'carpet-green': [114, 132, 105],
  'carpet-clay': [171, 126, 104],
}
const reads = (tone: Tone) => {
  const ink = inkOn(tone)
  return { sun: contrastOf(ink, tone, SUN), shade: contrastOf(ink, tone, SHADE) }
}

describe('the ink of what is painted on a floor', () => {
  it.each(Object.entries(FLOORS))('reads on %s, in the sun and in the shade', (_, tone) => {
    expect(reads(tone).sun).toBeGreaterThan(3.5)
    expect(reads(tone).shade).toBeGreaterThan(2.25)
  })

  it('reads on any floor that is added', () => {
    const steps = [0, 51, 102, 128, 153, 204, 255]
    for (const r of steps) {
      for (const g of steps) {
        for (const b of steps) {
          const { sun, shade } = reads([r, g, b])
          expect(sun, `${r} ${g} ${b}`).toBeGreaterThan(3.5)
          expect(shade, `${r} ${g} ${b}`).toBeGreaterThan(2.2)
        }
      }
    }
  })

  it('looks like paint and not like a sticker: no stronger than it needs to be', () => {
    expect(inkOn([245, 245, 245]).strength).toBeLessThan(0.8)
    expect(inkOn([30, 30, 30]).strength).toBeLessThan(0.8)
    expect(inkOn([245, 245, 245]).color).not.toEqual(inkOn([30, 30, 30]).color)
  })
})
