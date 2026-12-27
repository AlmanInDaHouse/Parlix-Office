/** A colour as the screen shows it, each channel from 0 to 255. */
export type Tone = readonly [r: number, g: number, b: number]

export interface Ink {
  color: Tone
  /** How much of what is under it is covered, from 0 to 1. */
  strength: number
}

/** Part of its own light that a floor shows by day in the sun and in the shade, seen on the screen. */
export const SUN = 1
export const SHADE = 0.3

const PALE: Tone = [255, 255, 255]
const DARK: Tone = [18, 27, 23]
/** Contrast that big letters need to be read with ease (WCAG AA). */
const ENOUGH = 3
/** Fainter than this it would look like a stain. */
const FAINTEST = 0.7

/**
 * White or black, whichever is read better on a floor, and no stronger than it needs to be. The shade
 * counts as much as the sun: a black that is clear on a sunny carpet is lost under a table.
 */
export function inkOn(tone: Tone): Ink {
  const read = (color: Tone, strength: number, light: number) =>
    contrastOf({ color, strength }, tone, light)
  const both = (color: Tone) => read(color, 1, SUN) * read(color, 1, SHADE)
  const color = both(PALE) > both(DARK) ? PALE : DARK
  let strength = FAINTEST
  while (strength < 1 && read(color, strength, SHADE) < ENOUGH) {
    strength = Math.min(1, strength + 0.02)
  }
  return { color, strength }
}

/** How many times lighter one is than the other, as WCAG measures it. */
export function contrastOf({ color, strength }: Ink, tone: Tone, light: number): number {
  const lit = (value: number) => encode(light * decode(value / 255))
  const under = tone.map(lit)
  const over = under.map((value, i) => lit(color[i] ?? 0) * strength + value * (1 - strength))
  const [a, b] = [luminance(over), luminance(under)]
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

const luminance = ([r = 0, g = 0, b = 0]: readonly number[]) =>
  0.2126 * decode(r) + 0.7152 * decode(g) + 0.0722 * decode(b)

/** From what the screen is told to the light it gives, and back (sRGB). */
const decode = (value: number) =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
const encode = (light: number) =>
  light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055
