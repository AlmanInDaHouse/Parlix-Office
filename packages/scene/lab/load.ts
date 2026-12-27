import type { PlacedObject } from '@office/contracts'
import {
  agentCard,
  type LabScene,
  labDesk,
  labGap,
  labObject,
  labPlan,
  labRoom,
  labWall,
} from './scene.ts'

const AGENTS = 30
const OBJECTS = 300
const COLORS = ['#3f9aa3', '#e07a4f', '#8f7fb3', '#79a361', '#5f7fbf', '#c79a4a']

const id = (index: number) => `carga-${index}`
/** Two open spaces of 15 desks, with a corridor between them. */
const deskAt = (index: number) => {
  const [row, column] = [Math.floor(index / 5), index % 5]
  return { x: 5 + column * 7, z: 3.5 + row * 6 + (row >= 3 ? 7 : 0) }
}

const base: PlacedObject[] = Array.from({ length: AGENTS }, (_, i) => {
  const { x, z } = deskAt(i)
  return [
    ...labDesk(
      id(i),
      x,
      z,
      { type: 'agent', id: id(i) },
      i % 3 === 0 ? { screen: 'device.monitor-dual' } : {},
    ),
    labObject(`${id(i)}-lampara`, 'lamp.desk', x - 1.25, z + 0.25, { rotation: 180, up: 0.74 }),
    labObject(`${id(i)}-cajones`, 'drawers.mobile', x + 1.25, z - 0.5, { rotation: 180 }),
    labObject(`${id(i)}-papelera`, 'decor.bin', x - 2, z - 0.5),
    labObject(`${id(i)}-torre`, 'device.tower', x + 0.5, z),
    labObject(`${id(i)}-telefono`, 'device.phone', x + 1.25, z, { rotation: 180, up: 0.74 }),
    labObject(`${id(i)}-planta`, 'plant.small', x + 1.25, z + 0.5, { up: 0.74 }),
  ]
}).flat()

/** Cabinets, shelves and plants against the side walls, until there are exactly 300 pieces. */
const FILL = [
  { piece: 'cabinet.low-160', length: 3.5, away: 0.75 },
  { piece: 'plant.medium', length: 1.5, away: 1 },
  { piece: 'shelf.open-100', length: 2.25, away: 0.75 },
  { piece: 'plant.large', length: 2, away: 1.25 },
  { piece: 'cabinet.tall-100', length: 2.25, away: 0.75 },
] as const
const furniture = base.filter(({ piece }) => !piece.startsWith('avatar.')).length
/** Each side of each room is a row that starts at the back wall and has to end before the front one. */
const filling = Array.from({ length: 4 }, (_, row) => {
  const count = Math.floor((OBJECTS - furniture + 3 - row) / 4)
  const isLeft = row % 2 === 0
  let z = row < 2 ? 0.5 : 24.5
  return Array.from({ length: count }, (_, i) => {
    const { piece, length, away } = FILL[i % FILL.length] ?? FILL[0]
    const middle = z + length / 2
    z += length
    return labObject(
      `relleno-${row}-${i}`,
      piece,
      isLeft ? away : 40 - away,
      Math.round(middle * 4) / 4,
      {
        rotation: isLeft ? 90 : 270,
      },
    )
  })
}).flat()

/** The size that the brief asks to hold at 60 frames per second: 30 agents and 300 objects. */
export const loadScene: LabScene = {
  plan: labPlan('Prueba de carga', {
    rooms: [
      labRoom('norte', 'Sala norte', 'oak', { x: 0, z: 0, w: 40, d: 19 }),
      labRoom('pasillo', 'Pasillo', 'terrazzo', { x: 0, z: 19, w: 40, d: 5 }),
      labRoom('sur', 'Sala sur', 'carpet-blue', { x: 0, z: 24, w: 40, d: 19 }),
    ],
    walls: [
      labWall('fondo', [0, 0, 40, 0], { thicknessMeters: 0.24 }),
      labWall('izquierda', [0, 0, 0, 43], { thicknessMeters: 0.24 }),
      labWall('derecha', [40, 0, 40, 43], { thicknessMeters: 0.24 }),
      labWall('delante', [0, 43, 40, 43], { thicknessMeters: 0.24 }),
      labWall('pasillo-norte', [0, 19, 40, 19], {
        openings: [labGap('n1', 3, 1.2), labGap('n2', 10.2, 1.2), labGap('n3', 15, 1.2)],
      }),
      labWall('pasillo-sur', [0, 24, 40, 24], {
        material: 'glass',
        thicknessMeters: 0.06,
        openings: [labGap('s1', 3, 1.2), labGap('s2', 10.2, 1.2), labGap('s3', 15, 1.2)],
      }),
    ],
    objects: [...base, ...filling],
  }),
  agents: Array.from({ length: AGENTS }, (_, i) =>
    agentCard(id(i), `Agente ${i + 1}`, { color: COLORS[i % COLORS.length] ?? '#3f9aa3' }),
  ),
  people: [],
  departments: [],
  devices: [],
}
