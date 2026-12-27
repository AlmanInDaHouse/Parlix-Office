/** Linear RGB, so that it can be interpolated and handed to Three as it is. */
export type Rgb = readonly [number, number, number]

/** The light of one moment of the day. Plain numbers: `Daylight` turns them into lights. */
export interface Daylight {
  /** The one that casts shadows: the sun or, at night, the moon. */
  key: {
    /** Where it comes from. 0 is the south (+z) and it grows towards the east (+x). */
    azimuth: number
    elevation: number
    color: Rgb
    intensity: number
  }
  /** What comes from everywhere else, and what glass and metal reflect. */
  sky: { zenith: Rgb; horizon: Rgb; ground: Rgb; intensity: number }
  /** How much of the electric light is on: 0 by day and 1 at night. */
  lamps: number
}

interface Moment extends Daylight {
  hour: number
}

const degrees = (value: number) => (value * Math.PI) / 180
const moment = (
  hour: number,
  [azimuth, elevation, color, intensity]: [number, number, Rgb, number],
  [zenith, horizon, ground, sky]: [Rgb, Rgb, Rgb, number],
  lamps: number,
): Moment => ({
  hour,
  key: { azimuth: degrees(azimuth), elevation: degrees(elevation), color, intensity },
  sky: { zenith, horizon, ground, intensity: sky },
  lamps,
})

const MOON: Rgb = [0.55, 0.72, 1]
const NIGHT: [Rgb, Rgb, Rgb, number] = [
  [0.2, 0.27, 0.42],
  [0.32, 0.37, 0.47],
  [0.22, 0.22, 0.24],
  0.3,
]
const DAY: [Rgb, Rgb, Rgb, number] = [
  [0.82, 0.92, 1.06],
  [1.08, 1.04, 0.98],
  [0.86, 0.8, 0.72],
  0.62,
]

const TWILIGHT: [Rgb, Rgb, Rgb, number] = [
  [0.3, 0.36, 0.56],
  [0.7, 0.56, 0.5],
  [0.3, 0.28, 0.28],
  0.24,
]
const DUSK: [Rgb, Rgb, Rgb, number] = [[0.24, 0.3, 0.54], [0.56, 0.44, 0.5], [0.3, 0.28, 0.3], 0.22]

/**
 * The day, as a photographer of models would light it. The camera looks from the south-east (45°), so
 * the sun goes round the back: from the right in the morning and from the left in the afternoon. That
 * way every wall drops its shadow on the floor that is in sight, and its two visible sides never have
 * the same tone. A plan does not say where its north is, so nobody is being lied to.
 */
const DAY_PLAN: readonly Moment[] = [
  moment(0, [282, 50, MOON, 0.42], NIGHT, 1),
  moment(5.6, [262, 48, MOON, 0.42], NIGHT, 1),
  moment(6.4, [258, 46, MOON, 0], TWILIGHT, 1),
  moment(6.45, [122, 20, [1, 0.62, 0.36], 0], TWILIGHT, 1),
  moment(
    7.4,
    [128, 26, [1, 0.72, 0.46], 1.7],
    [[0.62, 0.74, 0.96], [1.1, 0.92, 0.74], [0.7, 0.62, 0.54], 0.42],
    0.5,
  ),
  moment(8.8, [136, 37, [1, 0.88, 0.73], 2.5], DAY, 0),
  moment(11.6, [152, 51, [1, 0.95, 0.88], 2.75], DAY, 0),
  moment(13.4, [296, 53, [1, 0.96, 0.9], 2.75], DAY, 0),
  moment(16.6, [308, 44, [1, 0.92, 0.8], 2.7], DAY, 0),
  moment(
    18.6,
    [316, 31, [1, 0.78, 0.54], 2.3],
    [[0.7, 0.78, 0.98], [1.12, 0.94, 0.74], [0.78, 0.68, 0.56], 0.5],
    0,
  ),
  moment(
    19.8,
    [322, 22, [1, 0.58, 0.34], 1],
    [[0.42, 0.46, 0.74], [1, 0.66, 0.5], [0.5, 0.42, 0.38], 0.34],
    0.75,
  ),
  moment(20.5, [324, 20, [1, 0.5, 0.32], 0], DUSK, 1),
  moment(20.55, [298, 50, MOON, 0], DUSK, 1),
  moment(21.6, [294, 52, MOON, 0.42], NIGHT, 1),
  moment(24, [282, 50, MOON, 0.42], NIGHT, 1),
]

const mix = (a: number, b: number, t: number) => a + (b - a) * t
const mixColor = (a: Rgb, b: Rgb, t: number): Rgb => [
  mix(a[0], b[0], t),
  mix(a[1], b[1], t),
  mix(a[2], b[2], t),
]

/** The light at a local hour, from 0 to 24 with decimals. */
export function daylightAt(hour: number): Daylight {
  const now = ((hour % 24) + 24) % 24
  const next = DAY_PLAN.findIndex((candidate) => candidate.hour > now)
  const [from, to] = [DAY_PLAN[next - 1], DAY_PLAN[next]]
  if (!from || !to) throw new Error(`No hay luz para la hora ${hour}`)
  const linear = (now - from.hour) / (to.hour - from.hour)
  const t = linear * linear * (3 - 2 * linear)
  return {
    key: {
      azimuth: mix(from.key.azimuth, to.key.azimuth, t),
      elevation: mix(from.key.elevation, to.key.elevation, t),
      color: mixColor(from.key.color, to.key.color, t),
      intensity: mix(from.key.intensity, to.key.intensity, t),
    },
    sky: {
      zenith: mixColor(from.sky.zenith, to.sky.zenith, t),
      horizon: mixColor(from.sky.horizon, to.sky.horizon, t),
      ground: mixColor(from.sky.ground, to.sky.ground, t),
      intensity: mix(from.sky.intensity, to.sky.intensity, t),
    },
    lamps: mix(from.lamps, to.lamps, t),
  }
}

/** The hour of a clock on the wall, to pass as `hour`. */
export const hourOf = (date: Date) => date.getHours() + date.getMinutes() / 60
