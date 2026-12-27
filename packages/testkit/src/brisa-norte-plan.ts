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

interface Extra {
  elevation?: number
  ref?: PlanSubject
}

function put(
  id: string,
  piece: string,
  roomId: string,
  x: number,
  z: number,
  rotation = 0,
  { elevation = 0, ref }: Extra = {},
): PlacedObject {
  return {
    id,
    piece,
    position: { x, z },
    rotation: rotation % 360,
    elevationMeters: elevation,
    color: null,
    roomId,
    ref: ref ?? null,
    source: 'template',
  }
}

type Gear = 'laptop' | 'screen' | 'dual' | 'extra-screen' | 'phone' | 'plant' | 'lamp'
/** Piece and where it goes, in tiles: to the right of whoever sits there, and away from them. */
const GEAR: Record<Gear, [piece: string, right: number, ahead: number]> = {
  laptop: ['device.laptop', 0, 0],
  screen: ['device.monitor-27', 0, 0.5],
  dual: ['device.monitor-dual', 0, 0.5],
  'extra-screen': ['device.monitor-27', 0.75, 0.5],
  phone: ['device.phone', -0.75, 0],
  plant: ['plant.small', 1.25, 0.5],
  lamp: ['lamp.desk', -1.25, 0.25],
}

interface Workplace {
  id: string
  roomId: string
  x: number
  z: number
  /** Where they look, in degrees. The desk is in front of them. */
  facing?: 0 | 180
  who: PlanSubject
  gear: Gear[]
  desk?: string
  chair?: string
}

function workplace({ id, roomId, x, z, facing = 0, who, gear, ...pieces }: Workplace) {
  const turn = facing === 0 ? 1 : -1
  const big = pieces.desk === 'desk.boss-200'
  const top = big ? 0.75 : 0.74
  const seat = [x, z - 1.5 * turn] as const
  return [
    put(`${id}-mesa`, pieces.desk ?? 'desk.straight-160', roomId, x, z, facing),
    put(`${id}-silla`, pieces.chair ?? 'chair.office', roomId, ...seat, facing),
    put(`${id}-ocupante`, `avatar.${who.type}`, roomId, ...seat, facing, { ref: who }),
    ...gear.map((item) => {
      const [piece, side, ahead] = GEAR[item]
      const right = big && Math.abs(side) > 1 ? side * 1.4 : side
      const place = [x - right * turn, z + ahead * turn] as const
      return put(`${id}-${item}`, piece, roomId, ...place, facing + 180, { elevation: top })
    }),
  ]
}

const person = (index: number): PlanSubject => ({ type: 'person', id: demoId('person', index) })
const agent = (index: number): PlanSubject => ({ type: 'agent', id: demoId('agent', index) })

/**
 * 22 × 15 m. `packages/scene/test/example-office.test.ts` checks the furniture against the real size
 * of each piece: inside its room, not on top of another one and out of the way of the doors.
 */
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
        // Despacho del jefe
        ...workplace({
          id: 'jefe',
          roomId: 'sala-jefe',
          x: 5,
          z: 4.5,
          who: agent(1),
          gear: ['dual', 'lamp'],
          desk: 'desk.boss-200',
          chair: 'chair.executive',
        }),
        put('jefe-alfombra', 'decor.rug-300', 'sala-jefe', 5, 5),
        put('jefe-visita-1', 'chair.meeting', 'sala-jefe', 4, 6.5, 180),
        put('jefe-visita-2', 'chair.meeting', 'sala-jefe', 6, 6.5, 180),
        put('jefe-aparador', 'cabinet.low-160', 'sala-jefe', 0.75, 5, 90),
        put('jefe-planta-2', 'plant.small', 'sala-jefe', 0.75, 4, 0, { elevation: 0.76 }),
        put('jefe-estante-1', 'shelf.open-100', 'sala-jefe', 9.5, 2, 270),
        put('jefe-estante-2', 'shelf.open-100', 'sala-jefe', 9.5, 4.25, 270),
        put('jefe-planta', 'plant.large', 'sala-jefe', 1, 1),
        put('jefe-butaca', 'armchair.lounge', 'sala-jefe', 1.25, 8.5, 90),
        put('jefe-lampara', 'lamp.floor', 'sala-jefe', 3, 9.25),
        put('jefe-cuadro', 'decor.picture-90', 'sala-jefe', 9.75, 7, 270, { elevation: 1.4 }),

        // Dirección
        ...workplace({
          id: 'marta',
          roomId: 'sala-direccion',
          x: 13.25,
          z: 3.25,
          who: person(1),
          gear: ['laptop', 'phone', 'plant'],
        }),
        ...workplace({
          id: 'ivan',
          roomId: 'sala-direccion',
          x: 17,
          z: 3.25,
          who: person(2),
          gear: ['screen', 'phone'],
        }),
        ...workplace({
          id: 'ag-admin',
          roomId: 'sala-direccion',
          x: 17,
          z: 7.25,
          facing: 180,
          who: agent(2),
          gear: ['screen'],
        }),
        put('direccion-armario', 'cabinet.tall-100', 'sala-direccion', 10.75, 5.75, 90),
        put('direccion-aparador', 'cabinet.low-160', 'sala-direccion', 19.25, 5.25, 270),
        put('direccion-planta', 'plant.medium', 'sala-direccion', 10.75, 1),
        put('direccion-cuadro', 'decor.picture-90', 'sala-direccion', 19.75, 8.5, 270, {
          elevation: 1.4,
        }),

        // Sala de reuniones
        put('reuniones-mesa', 'table.meeting-240', 'sala-reuniones', 25, 5),
        ...[23.5, 25, 26.5].flatMap((x, index) => [
          put(`reuniones-silla-n${index + 1}`, 'chair.meeting', 'sala-reuniones', x, 3.25),
          put(`reuniones-silla-s${index + 1}`, 'chair.meeting', 'sala-reuniones', x, 6.75, 180),
        ]),
        put('reuniones-silla-o', 'chair.meeting', 'sala-reuniones', 22, 5, 90),
        put('reuniones-silla-e', 'chair.meeting', 'sala-reuniones', 28, 5, 270),
        put('reuniones-pantalla', 'device.screen-65', 'sala-reuniones', 20.25, 5, 90, {
          elevation: 1,
        }),
        put('reuniones-pizarra', 'decor.whiteboard-180', 'sala-reuniones', 29.75, 5, 270, {
          elevation: 0.9,
        }),
        put('reuniones-aparador', 'cabinet.low-160', 'sala-reuniones', 25, 0.75),
        put('reuniones-planta', 'plant.large', 'sala-reuniones', 28.75, 1.25),

        // Ciberseguridad e IT
        ...workplace({
          id: 'omar',
          roomId: 'sala-it',
          x: 34,
          z: 3.25,
          who: person(6),
          gear: ['dual', 'phone'],
        }),
        ...workplace({
          id: 'elena',
          roomId: 'sala-it',
          x: 38.5,
          z: 3.25,
          who: person(7),
          gear: ['laptop', 'extra-screen'],
        }),
        ...workplace({
          id: 'ag-it',
          roomId: 'sala-it',
          x: 34,
          z: 8,
          facing: 180,
          who: agent(4),
          gear: ['screen'],
        }),
        ...workplace({
          id: 'ag-seguridad',
          roomId: 'sala-it',
          x: 38.5,
          z: 8,
          facing: 180,
          who: agent(5),
          gear: ['screen'],
        }),
        put('it-cajonera', 'drawers.mobile', 'sala-it', 36.25, 3.25),
        put('it-armario-1', 'cabinet.tall-100', 'sala-it', 30.75, 2, 90),
        put('it-armario-2', 'cabinet.tall-100', 'sala-it', 30.75, 4.25, 90),
        put('it-servidor', 'device.rack-42u', 'sala-it', 42.75, 10.75, 270),
        put('it-red', 'device.rack-42u', 'sala-it', 42.75, 9.5, 270),
        put('it-wifi', 'device.access-point', 'sala-it', 37, 11.75, 180, { elevation: 2.3 }),
        put('it-planta', 'plant.medium', 'sala-it', 43, 1),

        // Pasillo
        put('pasillo-planta-1', 'plant.large', 'pasillo', 1.25, 12),
        put('pasillo-planta-2', 'plant.large', 'pasillo', 23, 15),
        put('pasillo-taquillas', 'locker.four', 'pasillo', 14.75, 17, 90),
        put('pasillo-perchero', 'decor.coat-stand', 'pasillo', 14.75, 19.25),
        put('pasillo-agua', 'kitchen.water-cooler', 'pasillo', 18.5, 10.5),
        put('pasillo-cuadro-1', 'decor.picture-90', 'pasillo', 3, 10.25, 0, { elevation: 1.4 }),
        put('pasillo-cuadro-2', 'decor.picture-90', 'pasillo', 16, 10.25, 0, { elevation: 1.4 }),

        // Atención al cliente
        ...workplace({
          id: 'nuria',
          roomId: 'sala-atencion',
          x: 4,
          z: 18.25,
          who: person(8),
          gear: ['screen', 'phone', 'plant'],
        }),
        ...workplace({
          id: 'pablo',
          roomId: 'sala-atencion',
          x: 9,
          z: 18.25,
          who: person(9),
          gear: ['laptop', 'phone'],
        }),
        ...workplace({
          id: 'sofia',
          roomId: 'sala-atencion',
          x: 4,
          z: 24.25,
          who: person(10),
          gear: ['screen', 'phone'],
        }),
        ...workplace({
          id: 'ag-atencion',
          roomId: 'sala-atencion',
          x: 9,
          z: 24.25,
          who: agent(6),
          gear: ['screen'],
        }),
        put('atencion-panel', 'decor.screen-160', 'sala-atencion', 6.5, 18.25, 90),
        put('atencion-cabina', 'decor.booth', 'sala-atencion', 1.5, 15.25, 90),
        put('atencion-aparador', 'cabinet.low-160', 'sala-atencion', 0.75, 21.25, 90),
        put('atencion-impresora', 'device.printer', 'sala-atencion', 13.25, 20.5, 270),
        put('atencion-estante-1', 'shelf.open-100', 'sala-atencion', 13.5, 23, 270),
        put('atencion-estante-2', 'shelf.open-100', 'sala-atencion', 13.5, 25.25, 270),
        put('atencion-mesa', 'table.round-120', 'sala-atencion', 10.5, 28),
        put('atencion-silla-1', 'chair.meeting', 'sala-atencion', 8.75, 28, 90),
        put('atencion-silla-2', 'chair.meeting', 'sala-atencion', 12.25, 28, 270),
        put('atencion-planta', 'plant.large', 'sala-atencion', 1.25, 28.75),

        // Cocina y descanso
        put('cocina-nevera', 'kitchen.fridge', 'cocina', 15, 21.75, 90),
        put('cocina-encimera', 'kitchen.counter-240', 'cocina', 15, 25, 90),
        put('cocina-cafetera', 'kitchen.coffee-machine', 'cocina', 15, 23.5, 90, {
          elevation: 0.9,
        }),
        put('cocina-planta-2', 'plant.small', 'cocina', 15, 26.75, 0, { elevation: 0.9 }),
        put('cocina-papelera', 'decor.bin', 'cocina', 14.75, 28.25),
        put('cocina-sofa', 'sofa.two', 'cocina', 22.75, 24, 270),
        put('cocina-mesa', 'table.coffee-100', 'cocina', 21, 24, 90),
        put('cocina-butaca', 'armchair.lounge', 'cocina', 22.75, 27, 270),
        put('cocina-lampara', 'lamp.floor', 'cocina', 23, 21.25),
        put('cocina-planta', 'plant.large', 'cocina', 22.75, 28.75),

        // Marketing y ventas
        ...workplace({
          id: 'laura',
          roomId: 'sala-ventas',
          x: 28,
          z: 18.25,
          who: person(3),
          gear: ['laptop', 'phone', 'lamp', 'plant'],
        }),
        ...workplace({
          id: 'diego',
          roomId: 'sala-ventas',
          x: 33,
          z: 18.25,
          who: person(4),
          gear: ['dual'],
        }),
        ...workplace({
          id: 'carla',
          roomId: 'sala-ventas',
          x: 38,
          z: 18.25,
          who: person(5),
          gear: ['laptop', 'phone'],
        }),
        ...workplace({
          id: 'ag-marketing',
          roomId: 'sala-ventas',
          x: 38,
          z: 26.5,
          who: agent(3),
          gear: ['screen'],
        }),
        put('ventas-panel-1', 'decor.screen-160', 'sala-ventas', 30.5, 18.25, 90),
        put('ventas-panel-2', 'decor.screen-160', 'sala-ventas', 35.5, 18.25, 90),
        put('ventas-aparador', 'cabinet.low-160', 'sala-ventas', 28, 23.25, 180),
        put('ventas-armario', 'cabinet.tall-100', 'sala-ventas', 43.25, 23, 270),
        put('ventas-pizarra', 'decor.whiteboard-180', 'sala-ventas', 32.5, 27.25, 90, {
          elevation: 0.9,
        }),
        put('ventas-mesa', 'table.round-120', 'sala-ventas', 34.75, 27.25),
        put('ventas-silla-1', 'chair.meeting', 'sala-ventas', 34.75, 25.5),
        put('ventas-silla-2', 'chair.meeting', 'sala-ventas', 34.75, 29, 180),
        put('ventas-planta-1', 'plant.large', 'sala-ventas', 42.75, 15),
        put('ventas-planta-2', 'plant.medium', 'sala-ventas', 25, 22.75),
        put('ventas-planta-3', 'plant.large', 'sala-ventas', 42.75, 28.75),
      ],
    },
  ],
}
