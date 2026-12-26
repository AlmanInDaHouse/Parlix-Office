import {
  type FloorFinish,
  type GridRect,
  type OfficePlan,
  type Opening,
  type PlacedObject,
  type PlanSubject,
  type Room,
  type RoomKind,
  TILE_METERS,
  type Wall,
  type WallMaterial,
} from '@office/contracts'
import { demoId } from './demo-id.ts'

const HEIGHT = 2.8

function room(
  id: string,
  name: string,
  kind: RoomKind,
  floor: FloorFinish,
  rects: GridRect[],
  departmentId: string | null = null,
): Room {
  return { id, name, kind, departmentId, rects, floor, source: 'template' }
}

const door = (id: string, offsetMeters: number, extra: { double?: boolean } = {}): Opening => ({
  kind: 'door',
  id,
  offsetMeters,
  widthMeters: extra.double ? 1.6 : 0.9,
  heightMeters: 2.1,
  leaf: extra.double ? 'double' : 'single',
  hinge: 'start',
  opensTo: 'right',
  source: 'template',
})
const windowAt = (id: string, offsetMeters: number, widthMeters: number): Opening => ({
  kind: 'window',
  id,
  offsetMeters,
  widthMeters,
  heightMeters: 1.6,
  sillMeters: 0.8,
  source: 'template',
})
const gap = (id: string, offsetMeters: number, widthMeters: number): Opening => ({
  kind: 'gap',
  id,
  offsetMeters,
  widthMeters,
  source: 'template',
})

function wall(
  id: string,
  [ax, az]: [number, number],
  [bx, bz]: [number, number],
  openings: Opening[] = [],
  material: WallMaterial = 'plaster',
): Wall {
  const outside = id.startsWith('w-ext')
  return {
    id,
    a: { x: ax, z: az },
    b: { x: bx, z: bz },
    thicknessMeters: outside ? 0.24 : material === 'glass' ? 0.06 : 0.12,
    material,
    openings,
    source: 'template',
  }
}

/** A desk with its chair and whoever sits there. They look towards the desk. */
function workplace(
  id: string,
  roomId: string,
  x: number,
  z: number,
  facing: 0 | 90 | 180 | 270,
  ref: PlanSubject,
): PlacedObject[] {
  const object = (
    suffix: string,
    piece: string,
    dx: number,
    dz: number,
    rotation: number,
    subject: PlanSubject | null = null,
  ): PlacedObject => ({
    id: `${id}-${suffix}`,
    piece,
    position: { x: x + dx, z: z + dz },
    rotation,
    elevationMeters: 0,
    color: null,
    roomId,
    ref: subject,
    source: 'template',
  })
  const behind = { 0: [0, -1.5], 90: [-1.5, 0], 180: [0, 1.5], 270: [1.5, 0] }[facing] as [
    number,
    number,
  ]
  return [
    object('mesa', 'desk.straight-160', 0, 0, facing),
    object('silla', 'chair.office', behind[0], behind[1], facing),
    object('ocupante', `avatar.${ref.type}`, behind[0], behind[1], facing, ref),
  ]
}

const person = (index: number): PlanSubject => ({ type: 'person', id: demoId('person', index) })
const agent = (index: number): PlanSubject => ({ type: 'agent', id: demoId('agent', index) })

/** 22 × 15 m. Furniture is the minimum to seat everyone; the scene lane completes it in phase 1. */
export const brisaNortePlan: OfficePlan = {
  schema: 'office-plan/1',
  tileMeters: TILE_METERS,
  name: 'Oficina central de Brisa Norte',
  floors: [
    {
      id: 'planta-baja',
      name: 'Planta baja',
      level: 0,
      heightMeters: HEIGHT,
      rooms: [
        room('sala-jefe', 'Despacho del jefe', 'boss', 'walnut', [{ x: 0, z: 0, w: 10, d: 10 }]),
        room(
          'sala-direccion',
          'Dirección',
          'department',
          'oak',
          [{ x: 10, z: 0, w: 10, d: 10 }],
          demoId('department', 1),
        ),
        room('sala-reuniones', 'Sala de reuniones', 'meeting', 'carpet-blue', [
          { x: 20, z: 0, w: 10, d: 10 },
        ]),
        room(
          'sala-it',
          'Ciberseguridad e IT',
          'department',
          'concrete',
          [{ x: 30, z: 0, w: 14, d: 12 }],
          demoId('department', 3),
        ),
        room('pasillo', 'Pasillo', 'common', 'terrazzo', [
          { x: 0, z: 10, w: 30, d: 4 },
          { x: 30, z: 12, w: 14, d: 2 },
          { x: 14, z: 14, w: 10, d: 6 },
        ]),
        room(
          'sala-atencion',
          'Atención al cliente',
          'department',
          'carpet-green',
          [{ x: 0, z: 14, w: 14, d: 16 }],
          demoId('department', 4),
        ),
        room('cocina', 'Cocina y descanso', 'common', 'tile', [{ x: 14, z: 20, w: 10, d: 10 }]),
        room(
          'sala-ventas',
          'Marketing y ventas',
          'department',
          'oak',
          [
            { x: 24, z: 14, w: 20, d: 10 },
            { x: 32, z: 24, w: 12, d: 6 },
          ],
          demoId('department', 2),
        ),
      ],
      walls: [
        wall(
          'w-ext-norte',
          [0, 0],
          [44, 0],
          [
            windowAt('v-n1', 1, 3),
            windowAt('v-n2', 6, 3),
            windowAt('v-n3', 11, 3),
            windowAt('v-n4', 16, 2.2),
            windowAt('v-n5', 19, 2.2),
          ],
        ),
        wall(
          'w-ext-este',
          [44, 0],
          [44, 30],
          [windowAt('v-e1', 1.5, 3), windowAt('v-e2', 8, 3), windowAt('v-e3', 12, 2.4)],
        ),
        wall('w-ext-sur-ventas', [32, 30], [44, 30], [windowAt('v-s1', 1.5, 3)]),
        wall('w-ext-ventas-oeste', [32, 24], [32, 30]),
        wall('w-ext-sur-ventas-2', [24, 24], [32, 24], [windowAt('v-s2', 0.8, 2.4)]),
        wall('w-ext-cocina-este', [24, 24], [24, 30]),
        wall(
          'w-ext-sur',
          [0, 30],
          [24, 30],
          [
            windowAt('v-s3', 1, 2.4),
            windowAt('v-s4', 4, 2.4),
            door('p-entrada', 8.7, { double: true }),
          ],
        ),
        wall('w-ext-oeste', [0, 0], [0, 30], [windowAt('v-o1', 1, 3), windowAt('v-o2', 9, 4)]),
        wall('w-jefe-este', [10, 0], [10, 10]),
        wall('w-jefe-sur', [0, 10], [10, 10], [door('p-jefe', 3.2)], 'wood'),
        wall('w-direccion-este', [20, 0], [20, 10]),
        wall('w-direccion-sur', [10, 10], [20, 10], [door('p-direccion', 0.6)]),
        wall('w-reuniones-este', [30, 0], [30, 12]),
        wall('w-reuniones-sur', [20, 10], [30, 10], [door('p-reuniones', 2.05)], 'glass'),
        wall('w-it-sur', [30, 12], [44, 12], [door('p-it', 0.6)]),
        wall('w-atencion-norte', [0, 14], [14, 14], [gap('h-atencion', 4.6, 1.8)], 'glass'),
        wall('w-atencion-este', [14, 14], [14, 30]),
        wall('w-cocina-norte', [14, 20], [24, 20], [gap('h-cocina', 1.5, 2)]),
        wall('w-ventas-norte', [24, 14], [44, 14], [door('p-ventas', 0.8)], 'glass'),
        wall('w-ventas-oeste', [24, 14], [24, 24], [gap('h-ventas', 1, 1.6)]),
      ],
      objects: [
        ...workplace('jefe', 'sala-jefe', 5, 4.5, 0, agent(1)),
        ...workplace('marta', 'sala-direccion', 13, 3, 0, person(1)),
        ...workplace('ivan', 'sala-direccion', 17, 3, 0, person(2)),
        ...workplace('ag-admin', 'sala-direccion', 17, 8, 180, agent(2)),
        ...workplace('omar', 'sala-it', 34, 3.5, 0, person(6)),
        ...workplace('elena', 'sala-it', 38, 3.5, 0, person(7)),
        ...workplace('ag-it', 'sala-it', 34, 8, 180, agent(4)),
        ...workplace('ag-seguridad', 'sala-it', 38, 8, 180, agent(5)),
        ...workplace('nuria', 'sala-atencion', 4, 18, 0, person(8)),
        ...workplace('pablo', 'sala-atencion', 9, 18, 0, person(9)),
        ...workplace('sofia', 'sala-atencion', 4, 24, 0, person(10)),
        ...workplace('ag-atencion', 'sala-atencion', 9, 24, 0, agent(6)),
        ...workplace('laura', 'sala-ventas', 28, 18, 0, person(3)),
        ...workplace('diego', 'sala-ventas', 33, 18, 0, person(4)),
        ...workplace('carla', 'sala-ventas', 38, 18, 0, person(5)),
        ...workplace('ag-marketing', 'sala-ventas', 38, 26, 0, agent(3)),
      ],
    },
  ],
}
