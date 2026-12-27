import * as z from 'zod'
import { Id, TILE_METERS } from './common.ts'
import {
  type FloorFinish,
  type OfficePlan,
  type Opening,
  type PieceId,
  type PlacedObject,
  PlanSubject,
  type RoomKind,
  type Wall,
  type WallMaterial,
} from './office-plan.ts'
import {
  door,
  type Gear,
  gap,
  outerWall,
  put,
  room,
  wall,
  windowAt,
  workplace,
} from './plan-parts.ts'

/** What a company says about its office before having one. */
export const OfficeOutline = z.strictObject({
  name: z.string().trim().min(1).max(120),
  /** Goes to the boss's office. Null leaves that desk empty. */
  orchestratorId: Id.nullable(),
  departments: z
    .array(
      z.strictObject({
        departmentId: Id.nullable(),
        name: z.string().trim().min(1).max(80),
        /**
         * One desk each. Null is a desk for somebody who has no record yet. Sixteen fit in a room:
         * whoever is left over is placed by hand in the editor.
         */
        places: z.array(PlanSubject.nullable()).max(16),
      }),
    )
    // With more, the front of the building has more windows than the plan admits in one wall.
    .max(10),
  meetingRooms: z.int().min(0).max(4),
  kitchen: z.boolean(),
})
export type OfficeOutline = z.infer<typeof OfficeOutline>

// Everything below is in tiles unless it says otherwise.

/** From the window to the corridor: two rows of desks, and room to walk between them. */
const DEPTH = 12
const CORRIDOR = 4
/** From one desk to the next one in its row. */
const COLUMN = 4.5
/** Every room has its door here, in metres from its left corner, and nothing in front of it. */
const DOOR_AT = 0.6

type Side = 'north' | 'south'
type Facing = 'corridor' | 'window' | 'left' | 'right'

/** Rooms on both sides are written once: each one is a mirror of the other across the corridor. */
const ROTATION: Record<Side, Record<Facing, number>> = {
  north: { corridor: 0, window: 180, right: 90, left: 270 },
  south: { corridor: 180, window: 0, right: 90, left: 270 },
}

/** Places things in a room by how far they are from its left wall (`u`) and from its window (`v`). */
interface Spot {
  width: number
  put(
    name: string,
    piece: PieceId,
    u: number,
    v: number,
    facing: Facing,
    elevation?: number,
  ): PlacedObject
  work(
    name: string,
    u: number,
    v: number,
    facing: 'corridor' | 'window',
    who: PlanSubject | null,
    gear: Gear[],
    pieces?: { desk: PieceId; chair: PieceId },
  ): PlacedObject[]
}

/** A room that does not know yet where it goes. */
interface Space {
  id: string
  name: string
  kind: RoomKind
  departmentId?: string | null
  floor: FloorFinish
  /** The least it needs along the corridor. */
  width: number
  /** How one comes in from the corridor. */
  way: { material: WallMaterial; opening: 'door' | 'gap' | 'open' }
  /** From where to where, starting at the window, its left wall is free for another one. */
  freeSide?: [from: number, to: number]
  furnish(at: Spot): PlacedObject[]
}

const quarter = (tiles: number) => Math.floor(tiles * 4) / 4

const DEPARTMENT_FLOORS: FloorFinish[] = [
  'carpet-green',
  'oak',
  'carpet-grey',
  'carpet-clay',
  'concrete',
  'carpet-blue',
]
/** So that not every desk is the same one. */
const DESKS: Gear[][] = [
  ['laptop', 'phone'],
  ['screen', 'phone', 'plant'],
  ['dual'],
  ['laptop', 'extra-screen', 'lamp'],
]

function gearOf(who: PlanSubject | null, index: number): Gear[] {
  if (!who) return []
  return who.type === 'agent' ? ['screen'] : (DESKS[index % DESKS.length] ?? [])
}

function department(
  { departmentId, name, places }: OfficeOutline['departments'][number],
  index: number,
): Space {
  const columns = Math.max(1, Math.ceil(places.length / 2))
  return {
    id: `sala-${index + 1}`,
    name,
    kind: 'department',
    departmentId,
    floor: DEPARTMENT_FLOORS[index % DEPARTMENT_FLOORS.length] ?? 'oak',
    width: Math.ceil(7.5 + COLUMN * (columns - 1)),
    way: { material: 'glass', opening: 'door' },
    freeSide: [1, 4.5],
    furnish({ width, put, work }) {
      // What is left over goes between the desks first, and then around them.
      const step = COLUMN + quarter(Math.min(1.5, (width - 7.5 - COLUMN * (columns - 1)) / columns))
      const first = 4 + quarter((width - 7.5 - step * (columns - 1)) / 2)
      const desks = places.flatMap((who, i) => {
        const u = first + step * Math.floor(i / 2)
        const gear = gearOf(who, i + index)
        return i % 2 === 0
          ? work(`puesto-${i + 1}`, u, 3.25, 'corridor', who, gear)
          : work(`puesto-${i + 1}`, u, 8, 'window', who, gear)
      })
      const last = first + step * (columns - 1)
      const isOdd = places.length % 2 === 1 || places.length === 0
      return [
        ...desks,
        ...(isOdd
          ? [
              put('mesa', 'table.round-120', last, 8.25, 'corridor'),
              put('mesa-silla-1', 'chair.meeting', last - 1.75, 8.25, 'right'),
              put('mesa-silla-2', 'chair.meeting', last + 1.75, 8.25, 'left'),
            ]
          : []),
        put('armario', 'cabinet.tall-100', 0.75, 6, 'right'),
        put('planta', 'plant.large', width - 1.25, 1.25, 'corridor'),
        ...(columns > 1 ? [put('planta-2', 'plant.medium', 1, 1, 'corridor')] : []),
        ...(columns > 2 ? [put('impresora', 'device.printer', width - 1, 10.75, 'left')] : []),
        columns > 1
          ? put('pizarra', 'decor.whiteboard-180', width - 0.25, 6, 'left', 0.9)
          : put('cuadro', 'decor.picture-90', width - 0.25, 6, 'left', 1.4),
      ]
    },
  }
}

const boss = (orchestratorId: string | null): Space => ({
  id: 'sala-jefe',
  name: 'Despacho del jefe',
  kind: 'boss',
  floor: 'walnut',
  width: 10,
  way: { material: 'wood', opening: 'door' },
  freeSide: [3, 9],
  furnish({ width, put, work }) {
    const middle = width / 2
    const who = orchestratorId ? { type: 'agent' as const, id: orchestratorId } : null
    return [
      ...work('puesto', middle, 4.5, 'corridor', who, ['dual', 'lamp'], {
        desk: 'desk.boss-200',
        chair: 'chair.executive',
      }),
      put('alfombra', 'decor.rug-300', middle, 5, 'corridor'),
      put('visita-1', 'chair.meeting', middle - 1, 6.5, 'window'),
      put('visita-2', 'chair.meeting', middle + 1, 6.5, 'window'),
      put('aparador', 'cabinet.low-160', 0.75, 6, 'right'),
      put('estante-1', 'shelf.open-100', width - 0.75, 3.25, 'left'),
      put('estante-2', 'shelf.open-100', width - 0.75, 5.5, 'left'),
      put('planta', 'plant.large', 1.25, 1.25, 'corridor'),
      put('lampara', 'lamp.floor', width - 1, 1, 'corridor'),
      put('butaca', 'armchair.lounge', width - 1.5, 9, 'left'),
      put('cuadro', 'decor.picture-90', width - 0.25, 9, 'left', 1.4),
    ]
  },
})

const meetingRoom = (index: number, total: number): Space => ({
  id: `reuniones-${index + 1}`,
  name: total > 1 ? `Sala de reuniones ${index + 1}` : 'Sala de reuniones',
  kind: 'meeting',
  floor: 'carpet-blue',
  width: 10,
  way: { material: 'glass', opening: 'door' },
  furnish({ width, put }) {
    const middle = width / 2
    const isBig = width >= 13
    const along = isBig ? [-2.25, -0.75, 0.75, 2.25] : [-1.5, 0, 1.5]
    const end = isBig ? 4.25 : 3
    return [
      put('mesa', isBig ? 'table.meeting-360' : 'table.meeting-240', middle, 6, 'corridor'),
      ...along.flatMap((u, i) => [
        put(`silla-a${i + 1}`, 'chair.meeting', middle + u, 4.25, 'corridor'),
        put(`silla-b${i + 1}`, 'chair.meeting', middle + u, 7.75, 'window'),
      ]),
      put('silla-c1', 'chair.meeting', middle - end, 6, 'right'),
      put('silla-c2', 'chair.meeting', middle + end, 6, 'left'),
      put('pantalla', 'device.screen-65', 0.25, 6, 'right', 1),
      put('pizarra', 'decor.whiteboard-180', width - 0.25, 6, 'left', 0.9),
      put('aparador', 'cabinet.low-160', middle, 0.75, 'corridor'),
      put('planta', 'plant.large', width - 1.25, 1.25, 'corridor'),
    ]
  },
})

const kitchenRoom: Space = {
  id: 'cocina',
  name: 'Cocina y descanso',
  kind: 'common',
  floor: 'tile',
  // One less, and the table in the middle leaves no way to the fridge.
  width: 11,
  way: { material: 'plaster', opening: 'gap' },
  furnish({ width, put }) {
    const table = quarter(width / 2) - 0.25
    return [
      put('nevera', 'kitchen.fridge', 1, 1.75, 'right'),
      put('encimera', 'kitchen.counter-240', 1, 5, 'right'),
      put('cafetera', 'kitchen.coffee-machine', 1, 3.5, 'right', 0.9),
      put('planta-2', 'plant.small', 1, 6.75, 'right', 0.9),
      put('papelera', 'decor.bin', 0.75, 8.25, 'right'),
      put('mesa', 'table.round-120', table, 7.5, 'corridor'),
      put('mesa-silla-1', 'chair.meeting', table - 1.75, 7.5, 'right'),
      put('mesa-silla-2', 'chair.meeting', table + 1.75, 7.5, 'left'),
      put('sofa', 'sofa.two', width - 1.25, 4, 'left'),
      put('mesa-baja', 'table.coffee-100', width - 4, 4, 'left'),
      put('butaca', 'armchair.lounge', width - 1.25, 7, 'left'),
      put('lampara', 'lamp.floor', width - 1, 1.25, 'corridor'),
      put('planta', 'plant.large', width - 1.25, 9.25, 'corridor'),
    ]
  },
}

/** Fills the short side when the other one is a good deal longer. */
const reception = (width: number): Space => ({
  id: 'recepcion',
  name: 'Recepción',
  kind: 'common',
  floor: 'terrazzo',
  width,
  way: { material: 'plaster', opening: 'open' },
  freeSide: [3, 9],
  furnish({ width, put }) {
    const middle = width / 2
    return [
      put('mostrador', 'desk.reception-240', middle, 4, 'corridor'),
      put('silla', 'chair.office', middle, 2.5, 'corridor'),
      put('sofa', 'sofa.two', width - 1.25, 8, 'left'),
      put('mesa-baja', 'table.coffee-100', width - 4, 8, 'left'),
      put('planta-1', 'plant.large', 1.25, 1.25, 'corridor'),
      put('planta-2', 'plant.large', width - 1.25, 1.25, 'corridor'),
    ]
  },
})

const lengthOf = (spaces: Space[]) => spaces.reduce((sum, { width }) => sum + width, 0)

/** Shares what is missing among the rooms of a side, so that both end at the same wall. */
function stretch(spaces: Space[], length: number): number[] {
  const missing = length - lengthOf(spaces)
  const each = Math.floor(missing / spaces.length)
  return spaces.map(({ width }, i) => width + each + (i < missing % spaces.length ? 1 : 0))
}

/** As many windows as fit in a wall, all the same and evenly spaced. In metres. */
function windowsAlong(id: string, from: number, length: number): Opening[] {
  const count = Math.max(1, Math.round((length - 1.2) / 3.2))
  const pane = Math.floor(Math.min(3, (length - 1.2 - 0.5 * (count - 1)) / count) * 10) / 10
  const between = (length - pane * count) / (count + 1)
  return Array.from({ length: count }, (_, i) =>
    windowAt(`${id}-ventana-${i + 1}`, cm(from + between + (pane + between) * i), pane),
  )
}
const cm = (meters: number) => Math.round(meters * 100) / 100
const meters = (tiles: number) => tiles * TILE_METERS

function wayIn({ id, way }: Space, width: number, side: Side): Opening {
  if (way.opening === 'gap') return gap(`${id}-paso`, DOOR_AT, 2)
  if (way.opening === 'open') return gap(`${id}-paso`, DOOR_AT, meters(width) - 2 * DOOR_AT)
  // Into the room, not onto whoever walks by.
  return door(`${id}-puerta`, DOOR_AT, { opensTo: side === 'north' ? 'left' : 'right' })
}

/**
 * A first office for a company: the boss's office, a room for each department with a desk for
 * everybody, and a corridor in the middle. It is a place to start from in the editor, not the
 * office they have. The same outline always gives the same plan.
 */
export function arrangeOffice(outline: OfficeOutline): OfficePlan {
  const north = [boss(outline.orchestratorId)]
  const south: Space[] = []
  for (const space of [
    ...outline.departments.map(department),
    ...Array.from({ length: outline.meetingRooms }, (_, i) => meetingRoom(i, outline.meetingRooms)),
    ...(outline.kitchen ? [kitchenRoom] : []),
  ]) {
    ;(lengthOf(south) <= lengthOf(north) ? south : north).push(space)
  }
  const [short, long] = lengthOf(north) < lengthOf(south) ? [north, south] : [south, north]
  const left = lengthOf(long) - lengthOf(short)
  if (short.length > 0 && left >= 8) short.push(reception(Math.min(left, 14)))

  const length = lengthOf(long)
  const depth = DEPTH + CORRIDOR + (south.length > 0 ? DEPTH : 0)
  const corridor = room('pasillo', 'Pasillo', 'common', 'terrazzo', [
    { x: 0, z: DEPTH, w: length, d: CORRIDOR },
  ])
  const rooms = [corridor]
  const walls: Wall[] = []
  const objects: PlacedObject[] = []
  const windows: Record<Side, Opening[]> = { north: [], south: [] }
  const westWindows: Record<Side, Opening[]> = { north: [], south: [] }

  for (const [side, spaces] of [['north', north] as const, ['south', south] as const]) {
    const isNorth = side === 'north'
    const [outer, inner] = isNorth ? [0, DEPTH] : [depth, depth - DEPTH]
    const across = (v: number) => (isNorth ? v : depth - v)
    let x = 0
    for (const [i, width] of stretch(spaces, length).entries()) {
      const space = spaces[i]
      if (!space) continue
      const { id } = space
      const from = x
      x += width
      const rect = { x: from, z: Math.min(outer, inner), w: width, d: DEPTH }
      rooms.push(room(id, space.name, space.kind, space.floor, [rect], space.departmentId ?? null))
      windows[side].push(...windowsAlong(id, meters(from), meters(width)))
      if (i > 0)
        walls.push(wall(`${id}-oeste`, [from, Math.min(outer, inner)], [from, rect.z + DEPTH]))
      else if (space.freeSide) {
        const [a, b] = space.freeSide.map(across) as [number, number]
        westWindows[side].push(
          windowAt(`${id}-ventana-oeste`, meters(Math.min(a, b)), meters(Math.abs(b - a))),
        )
      }
      walls.push(
        wall(
          `${id}-pasillo`,
          [from, inner],
          [x, inner],
          [wayIn(space, width, side)],
          space.way.material,
        ),
      )
      const turn = ROTATION[side]
      objects.push(
        ...space.furnish({
          width,
          put: (name, piece, u, v, facing, elevation = 0) =>
            put(`${id}-${name}`, piece, id, from + u, across(v), turn[facing], { elevation }),
          work: (name, u, v, facing, who, gear, pieces) =>
            workplace({
              id: `${id}-${name}`,
              roomId: id,
              x: from + u,
              z: across(v),
              facing: turn[facing] as 0 | 180,
              who,
              gear,
              ...pieces,
            }),
        }),
      )
      if (isNorth && i === 1 && space.kind !== 'common') {
        objects.push(
          put('pasillo-agua', 'kitchen.water-cooler', 'pasillo', from + 4.5, DEPTH + 0.5),
        )
      }
    }
  }
  if (south.length === 0) windows.south = windowsAlong('pasillo', 0, meters(length))

  const entrance = door('entrada', meters(DEPTH) + 0.2, { double: true })
  walls.unshift(
    outerWall('w-norte', [0, 0], [length, 0], windows.north),
    outerWall(
      'w-este',
      [length, 0],
      [length, depth],
      [windowAt('pasillo-ventana-este', meters(DEPTH) + 0.4, 1.2)],
    ),
    outerWall('w-sur', [0, depth], [length, depth], windows.south),
    outerWall(
      'w-oeste',
      [0, 0],
      [0, depth],
      [...westWindows.north, entrance, ...westWindows.south],
    ),
  )
  // Across from the reception, which has no wall on this side.
  const plantAt = short === south ? DEPTH + 1 : DEPTH + CORRIDOR - 1
  objects.push(
    put('pasillo-perchero', 'decor.coat-stand', 'pasillo', 4, DEPTH + 0.75),
    put('pasillo-cuadro', 'decor.picture-90', 'pasillo', 6.5, DEPTH + 0.25, 0, { elevation: 1.4 }),
    put('pasillo-planta', 'plant.large', 'pasillo', length - 1.25, plantAt),
  )

  return {
    schema: 'office-plan/1',
    tileMeters: TILE_METERS,
    name: outline.name,
    floors: [
      { id: 'planta-1', name: 'Planta 1', level: 0, heightMeters: 2.8, rooms, walls, objects },
    ],
  }
}
