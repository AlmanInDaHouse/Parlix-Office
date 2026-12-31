import type { Floor, Wall } from '@office/contracts'
import type { Footprint } from '../geometry/footprint.ts'
import { type FloorPoint, toWorld } from '../geometry/world.ts'
import { specOf } from '../pieces/specs.ts'
import type { Rgb } from './daylight.ts'

/** Something that gives light at night. In metres. */
export interface Lamp extends FloorPoint {
  height: number
  /** Beyond this it is not worth painting. */
  reach: number
  color: Rgb
  power: number
  /** It stands on a table, which keeps its light from the floor. */
  isOnTable?: boolean
}

const WARM: Rgb = [1, 0.85, 0.66]
const HEAD: Rgb = [1, 0.79, 0.54]
const COOL: Rgb = [0.66, 0.86, 1]
/** One lamp on the ceiling every so many metres, more or less. */
const CEILING_STEP = 2.9
const CEILING_HEIGHT = 2.3

/** Every light of a floor: the ceiling of each room, the lamps and the screens. */
export function lampsOf(floor: Floor, footprints: readonly Footprint[]): Lamp[] {
  const ceiling = floor.rooms.flatMap((room) =>
    room.rects.flatMap((rect) => {
      const [across, deep] = [toWorld(rect.w), toWorld(rect.d)]
      const columns = Math.max(1, Math.round(across / CEILING_STEP))
      const rows = Math.max(1, Math.round(deep / CEILING_STEP))
      return Array.from({ length: columns * rows }, (_, i) => ({
        x: toWorld(rect.x) + ((i % columns) + 0.5) * (across / columns),
        z: toWorld(rect.z) + (Math.floor(i / columns) + 0.5) * (deep / rows),
        height: CEILING_HEIGHT,
        reach: 5,
        color: WARM,
        // The same light per square metre whatever the shape of the room.
        power: (1.45 * across * deep) / (columns * rows),
      }))
    }),
  )
  return [...ceiling, ...footprints.flatMap(lampOf)]
}

function lampOf({ object, x, z, rotation, d, bottom }: Footprint): Lamp[] {
  const { category } = specOf(object.piece)
  const isOnTable = bottom > 0.3
  const ahead = (meters: number) => ({
    x: x + Math.sin(rotation) * meters,
    z: z + Math.cos(rotation) * meters,
  })
  if (category === 'light') {
    return object.piece === 'lamp.desk'
      ? [{ ...ahead(0.1), height: 0.5, reach: 2.2, color: HEAD, power: 1.5, isOnTable }]
      : [{ ...ahead(0), height: 1.3, reach: 4, color: HEAD, power: 8 }]
  }
  if (object.piece.startsWith('device.monitor') || object.piece === 'device.laptop') {
    return [{ ...ahead(d / 2 + 0.3), height: 0.5, reach: 1.5, color: COOL, power: 0.35, isOnTable }]
  }
  if (object.piece === 'device.screen-65') {
    return [{ ...ahead(0.5), height: 0.9, reach: 3, color: COOL, power: 1.6 }]
  }
  return []
}

/** A stretch of wall that stops the light. It runs along x or along z. */
interface Blocker {
  alongX: boolean
  at: number
  from: number
  to: number
}

function blockersOf(floor: Floor): Blocker[] {
  return floor.walls.filter((wall) => wall.material !== 'glass').flatMap(solidStretches)
}

/** The wall without its openings: doors stand open, and windows let light through. */
function solidStretches(wall: Wall): Blocker[] {
  const alongX = wall.a.z === wall.b.z
  const [a, b] = alongX ? [wall.a.x, wall.b.x] : [wall.a.z, wall.b.z]
  const start = toWorld(a)
  const forward = Math.sign(b - a)
  const at = toWorld(alongX ? wall.a.z : wall.a.x)
  const stretch = (from: number, to: number): Blocker => {
    const ends = [start + forward * from, start + forward * to]
    return { alongX, at, from: Math.min(...ends), to: Math.max(...ends) }
  }
  const stretches: Blocker[] = []
  let done = 0
  const openings = [...wall.openings].sort((one, other) => one.offsetMeters - other.offsetMeters)
  for (const { offsetMeters, widthMeters } of openings) {
    if (offsetMeters > done) stretches.push(stretch(done, offsetMeters))
    done = offsetMeters + widthMeters
  }
  const length = Math.abs(toWorld(b - a))
  if (length > done) stretches.push(stretch(done, length))
  return stretches
}

export interface LampArea {
  minX: number
  minZ: number
  width: number
  depth: number
}

/** The light that reaches each spot of the floor, as a picture seen from above. */
export interface LampMap extends LampArea {
  columns: number
  rows: number
  /** Red, green, blue, and which part of it comes from the top of a table, row by row from the back. */
  light: Float32Array
}

const CELL = 0.1
const DIRECTIONS = 512

/**
 * Paints where the light of every lamp arrives. Each one looks around first and notes how far it sees
 * in every direction; after that, whether a spot is lit is one comparison, so a hundred lamps take a
 * few milliseconds. It is done once, when the office changes.
 */
export function paintLamps(lamps: readonly Lamp[], floor: Floor, area: LampArea): LampMap {
  const columns = Math.max(1, Math.round(area.width / CELL))
  const rows = Math.max(1, Math.round(area.depth / CELL))
  const light = new Float32Array(columns * rows * 4)
  const total = new Float32Array(columns * rows)
  const blockers = blockersOf(floor)
  const sight = new Float32Array(DIRECTIONS)

  for (const lamp of lamps) {
    look(lamp, blockers, sight)
    const [r, g, b] = lamp.color
    const [firstX, lastX] = span(lamp.x - area.minX, lamp.reach, columns)
    const [firstZ, lastZ] = span(lamp.z - area.minZ, lamp.reach, rows)
    for (let row = firstZ; row <= lastZ; row++) {
      const dz = area.minZ + (row + 0.5) * CELL - lamp.z
      for (let column = firstX; column <= lastX; column++) {
        const dx = area.minX + (column + 0.5) * CELL - lamp.x
        const away = Math.hypot(dx, dz)
        if (away >= lamp.reach) continue
        const seen = visible(sight, dx, dz, away)
        if (seen === 0) continue
        // A small lamp over a table: the cosine at the floor and the square of the distance.
        const fall = lamp.height / (lamp.height ** 2 + away ** 2) ** 1.5
        const edge = 1 - (away / lamp.reach) ** 2
        const amount = lamp.power * fall * edge * edge * seen
        const index = (row * columns + column) * 4
        light[index] = (light[index] ?? 0) + r * amount
        light[index + 1] = (light[index + 1] ?? 0) + g * amount
        light[index + 2] = (light[index + 2] ?? 0) + b * amount
        if (lamp.isOnTable) light[index + 3] = (light[index + 3] ?? 0) + amount
        total[index / 4] = (total[index / 4] ?? 0) + amount
      }
    }
  }
  total.forEach((amount, cell) => {
    if (amount > 0) light[4 * cell + 3] = (light[4 * cell + 3] ?? 0) / amount
  })
  return { ...area, columns, rows, light }
}

function span(at: number, reach: number, count: number): [number, number] {
  return [
    Math.max(0, Math.floor((at - reach) / CELL)),
    Math.min(count - 1, Math.ceil((at + reach) / CELL)),
  ]
}

/** How far there is from a lamp to the first wall, all around. */
function look(from: FloorPoint, blockers: readonly Blocker[], sight: Float32Array) {
  for (let i = 0; i < DIRECTIONS; i++) {
    const turn = ((i + 0.5) / DIRECTIONS) * 2 * Math.PI - Math.PI
    const [dx, dz] = [Math.cos(turn), Math.sin(turn)]
    let nearest = Number.POSITIVE_INFINITY
    for (const { alongX, at, from: start, to: end } of blockers) {
      const [across, along] = alongX ? [dz, dx] : [dx, dz]
      const gap = at - (alongX ? from.z : from.x)
      const away = gap / across
      if (!(away > 0) || away >= nearest) continue
      const hit = (alongX ? from.x : from.z) + along * away
      if (hit >= start && hit <= end) nearest = away
    }
    sight[i] = nearest
  }
}

/** Between 0 and 1: two neighbouring directions are mixed, which softens the edge of a doorway. */
function visible(sight: Float32Array, dx: number, dz: number, away: number): number {
  const at = ((Math.atan2(dz, dx) + Math.PI) / (2 * Math.PI)) * DIRECTIONS - 0.5
  const low = Math.floor(at)
  const part = at - low
  const reaches = (index: number) =>
    away < (sight[(index + DIRECTIONS) % DIRECTIONS] ?? 0) ? 1 : 0
  return reaches(low) * (1 - part) + reaches(low + 1) * part
}

/** What a spot receives, in the cell where it falls, and which part of that the floor does not. */
export function lightAt(map: LampMap, x: number, z: number): [...Rgb, fromTables: number] {
  const column = Math.floor((x - map.minX) / CELL)
  const row = Math.floor((z - map.minZ) / CELL)
  const index = (row * map.columns + column) * 4
  const [r = 0, g = 0, b = 0, fromTables = 0] = map.light.subarray(index, index + 4)
  return [r, g, b, fromTables]
}
