import type { Floor, Opening, PlacedObject, PlanSubject, Room, Wall } from '@office/contracts'

/** Small floors for the geometry tests, so that each test only writes what it is about. */
export const room = (id: string, ...rects: [number, number, number, number][]): Room => ({
  id,
  name: id,
  kind: 'common',
  departmentId: null,
  rects: rects.map(([x, z, w, d]) => ({ x, z, w, d })),
  floor: 'oak',
  source: 'manual',
})

export const wall = (
  id: string,
  [ax, az]: [number, number],
  [bx, bz]: [number, number],
  extra: Partial<Wall> = {},
): Wall => ({
  id,
  a: { x: ax, z: az },
  b: { x: bx, z: bz },
  thicknessMeters: 0.2,
  material: 'plaster',
  openings: [],
  source: 'manual',
  ...extra,
})

export const door = (offsetMeters: number, extra: Partial<Opening> = {}): Opening =>
  ({
    kind: 'door',
    id: `d${offsetMeters}`,
    offsetMeters,
    widthMeters: 0.9,
    heightMeters: 2.1,
    leaf: 'single',
    hinge: 'start',
    opensTo: 'right',
    source: 'manual',
    ...extra,
  }) as Opening

export const windowAt = (offsetMeters: number, extra: Partial<Opening> = {}): Opening =>
  ({
    kind: 'window',
    id: `v${offsetMeters}`,
    offsetMeters,
    widthMeters: 1,
    heightMeters: 1.6,
    sillMeters: 0.8,
    source: 'manual',
    ...extra,
  }) as Opening

export const object = (
  id: string,
  piece: string,
  [x, z]: [number, number],
  extra: { rotation?: number; ref?: PlanSubject; elevationMeters?: number } = {},
): PlacedObject => ({
  id,
  piece,
  position: { x, z },
  rotation: 0,
  elevationMeters: 0,
  color: null,
  roomId: null,
  ref: null,
  source: 'manual',
  ...extra,
})

export const floorOf = (parts: Partial<Pick<Floor, 'rooms' | 'walls' | 'objects'>>): Floor => ({
  id: 'f',
  name: 'Planta',
  level: 0,
  heightMeters: 2.8,
  rooms: [],
  walls: [],
  objects: [],
  ...parts,
})
