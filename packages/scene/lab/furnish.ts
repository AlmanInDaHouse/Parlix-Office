import type { OfficePlan, PlacedObject } from '@office/contracts'

type Turn = 0 | 90 | 180 | 270
type Entry = [
  piece: string,
  x: number,
  z: number,
  rotation?: Turn,
  elevation?: number,
  color?: string,
]

/** What is missing in each room of Brisa Norte for it to look used. In tiles, like the plan. */
const ROOMS: Record<string, Entry[]> = {
  'sala-jefe': [
    ['decor.rug-300', 5, 5, 0, 0, '#8c8577'],
    ['cabinet.low-160', 0.75, 6, 90],
    ['plant.small', 0.75, 7, 0, 0.76],
    ['shelf.open-100', 9.25, 2, 270],
    ['plant.large', 1.25, 1.25],
    ['chair.meeting', 4, 6.75, 180],
    ['chair.meeting', 6, 6.75, 180],
    ['lamp.floor', 9, 8.75],
    ['decor.picture-90', 0.25, 9, 90, 1.2],
  ],
  'sala-direccion': [
    ['cabinet.tall-100', 10.75, 6, 90],
    ['cabinet.tall-100', 10.75, 8, 90],
    ['plant.medium', 19, 1],
    ['decor.bin', 15, 3.25],
    ['drawers.mobile', 18.75, 9.5, 180],
  ],
  'sala-reuniones': [
    ['table.meeting-240', 25, 5.25],
    ['chair.meeting', 23.5, 3.25],
    ['chair.meeting', 25, 3.25],
    ['chair.meeting', 26.5, 3.25],
    ['chair.meeting', 23.5, 7.25, 180],
    ['chair.meeting', 25, 7.25, 180],
    ['chair.meeting', 26.5, 7.25, 180],
    ['device.screen-65', 20.25, 5.25, 90, 1],
    ['decor.whiteboard-180', 21.75, 0.25, 0, 0.9],
    ['plant.large', 29, 1.25],
    ['device.laptop', 25, 4.75, 180, 0.74],
  ],
  'sala-it': [
    ['device.rack-42u', 31, 1.25],
    ['device.rack-42u', 32.25, 1.25],
    ['cabinet.tall-100', 30.75, 9.5, 90],
    ['locker.four', 43, 10.5, 270],
    ['plant.medium', 43, 1],
    ['decor.bin', 36.75, 1.5],
    ['device.tower', 36, 3.25],
    ['device.tower', 40, 3.25],
  ],
  pasillo: [
    ['sofa.two', 15, 17, 90, 0, '#818c7e'],
    ['table.coffee-100', 16.75, 17, 90],
    ['plant.small', 16.75, 16.75, 0, 0.4],
    ['plant.large', 23, 15],
    ['device.printer', 1, 12, 90],
    ['cabinet.low-160', 27, 10.75],
    ['decor.coat-stand', 43.25, 13],
    ['device.access-point', 12, 10.25, 0, 2.4],
  ],
  'sala-atencion': [
    ['decor.rug-300', 6.5, 28, 0, 0, '#c9bfa8'],
    ['decor.screen-160', 6.5, 18.5, 90, 0, '#97a392'],
    ['decor.screen-160', 6.5, 24.5, 90, 0, '#97a392'],
    ['decor.booth', 12.5, 28.5, 270],
    ['cabinet.low-160', 0.75, 21, 90],
    ['plant.medium', 1, 28.75],
    ['plant.small', 0.75, 21.75, 0, 0.76],
    ['drawers.mobile', 5.75, 16.5],
    ['drawers.mobile', 10.75, 16.5],
    ['armchair.lounge', 5, 28, 90, 0, '#a98f74'],
    ['armchair.lounge', 8, 28, 270, 0, '#a98f74'],
  ],
  cocina: [
    ['kitchen.counter-240', 17.25, 21],
    ['kitchen.coffee-machine', 15.75, 20.75, 0, 0.9],
    ['kitchen.fridge', 22.75, 21],
    ['kitchen.water-cooler', 14.75, 23, 90],
    ['table.round-120', 21, 25.5],
    ['chair.meeting', 19.5, 25.5, 90, 0, '#b28a6a'],
    ['chair.meeting', 22.5, 25.5, 270, 0, '#b28a6a'],
    ['chair.meeting', 21, 24, 0, 0, '#b28a6a'],
    ['plant.small', 21, 25.5, 0, 0.74],
    ['decor.bin', 14.75, 25],
  ],
  'sala-ventas': [
    ['table.high-160', 27.5, 21.5],
    ['stool.high', 26.5, 20.5],
    ['stool.high', 28.5, 20.5],
    ['stool.high', 26.5, 22.5, 180],
    ['stool.high', 28.5, 22.5, 180],
    ['sofa.three', 34, 28.75, 180, 0, '#96705f'],
    ['table.coffee-100', 34.25, 26.75],
    ['shelf.open-100', 32.75, 25.5, 90],
    ['plant.large', 43, 15.25],
    ['plant.medium', 43, 28.75],
    ['cabinet.low-160', 43.25, 21, 270],
    ['cabinet.low-160', 43.25, 24.25, 270],
    ['lamp.floor', 41.5, 28.75],
    ['decor.whiteboard-180', 24.25, 21, 90, 0.9],
    ['decor.bin', 30.5, 17.75],
    ['drawers.mobile', 29.75, 16.5],
    ['drawers.mobile', 34.75, 16.5],
  ],
}

/** What stands on a desk: across it to the right, and away from whoever sits there, in tiles. */
const DESK: [piece: string, across: number, away: number, height: number][] = [
  ['device.monitor-27', 0, 0.25, 0.74],
  ['lamp.desk', -1.25, 0.25, 0.74],
]
const WITH_TWO_SCREENS = new Set(['omar', 'elena', 'ag-seguridad', 'carla'])
const WITH_LAPTOP = new Set(['ivan', 'laura', 'pablo'])

/** The example office with its furniture complete. Same walls, same seats, nobody moves. */
export function furnish(plan: OfficePlan): OfficePlan {
  return {
    ...plan,
    floors: plan.floors.map((floor) => ({
      ...floor,
      objects: [
        ...floor.objects,
        ...Object.entries(ROOMS).flatMap(([roomId, entries]) =>
          entries.map(([piece, x, z, rotation = 0, elevation = 0, color = null as never], index) =>
            place(`${roomId}-${index}`, piece, { x, z }, rotation, elevation, roomId, color),
          ),
        ),
        ...floor.objects.filter(({ id }) => id.endsWith('-mesa')).flatMap(onDesk),
      ],
    })),
  }
}

function onDesk(desk: PlacedObject): PlacedObject[] {
  const owner = desk.id.replace('-mesa', '')
  const turn = (desk.rotation * Math.PI) / 180
  const [sin, cos] = [Math.round(Math.sin(turn)), Math.round(Math.cos(turn))]
  return DESK.map(([piece, across, away, height], index) => {
    const swapped =
      index === 0 && WITH_TWO_SCREENS.has(owner)
        ? 'device.monitor-dual'
        : index === 0 && WITH_LAPTOP.has(owner)
          ? 'device.laptop'
          : piece
    return place(
      `${owner}-encima-${index}`,
      swapped,
      {
        x: desk.position.x + across * cos + away * sin,
        z: desk.position.z - across * sin + away * cos,
      },
      // Screens look back at the person, who looks the way the desk does.
      ((desk.rotation + 180) % 360) as Turn,
      height,
      desk.roomId,
    )
  })
}

function place(
  id: string,
  piece: string,
  position: { x: number; z: number },
  rotation: Turn,
  elevationMeters: number,
  roomId: string | null,
  color: string | null = null,
): PlacedObject {
  return {
    id,
    piece,
    position,
    rotation,
    elevationMeters,
    color,
    roomId,
    ref: null,
    source: 'manual',
  }
}
