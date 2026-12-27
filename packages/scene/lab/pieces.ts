import type { FloorFinish, PlacedObject, Wall } from '@office/contracts'
import { DEFAULT_AVATAR } from '@office/contracts'
import { PIECES, type PieceCategory, type PieceSpec } from '../src/catalog/index.ts'
import {
  agentCard,
  type LabScene,
  labObject,
  labPlan,
  labRoom,
  labWall,
  personCard,
} from './scene.ts'

/** Each family in its own room, and each room with one of the nine floors. */
const ROOMS: [category: PieceCategory, name: string, floor: FloorFinish][] = [
  ['desk', 'Mesas de trabajo', 'oak'],
  ['seat', 'Asientos', 'carpet-grey'],
  ['table', 'Mesas', 'terrazzo'],
  ['storage', 'Almacenaje', 'concrete'],
  ['device', 'Equipos', 'carpet-blue'],
  ['kitchen', 'Cocina', 'tile'],
  ['decor', 'Decoración', 'walnut'],
  ['light', 'Luz', 'carpet-clay'],
  ['figure', 'Figuras', 'carpet-green'],
]
const COLUMNS = 3
const [WIDE, DEEP] = [18, 15]
const TABLE = PIECES.find(({ id }) => id === 'desk.straight-120') as PieceSpec
const AGENT = 'agente'
const PERSON = 'persona'

/** The pieces of one family in rows: each on the floor, on a table or on a wall, as it is used. */
function arrange(pieces: readonly PieceSpec[], left: number, back: number) {
  const objects: PlacedObject[] = []
  const walls: Wall[] = []
  let [x, z, deepest] = [left + 1, back + 1, 0]
  for (const piece of pieces) {
    const { id, mount } = piece
    const under = mount === 'surface' ? TABLE : piece
    const [w, d] = [
      Math.ceil(under.size.w * 2) + (mount === 'wall' ? 1 : 0),
      Math.ceil(under.size.d * 2),
    ]
    if (x + w > left + WIDE - 1) {
      x = left + 1
      z += deepest + 2
      deepest = 0
    }
    const name = id.replace('.', '-')
    const middle = { x: x + w / 2, z: mount === 'wall' ? z + 0.25 : z + d / 2 }
    if (mount === 'wall') walls.push(labWall(`pared-${name}`, [x, z, x + w, z]))
    if (mount === 'surface') objects.push(labObject(`mesa-${name}`, TABLE.id, middle.x, middle.z))
    const type = id === 'avatar.agent' ? 'agent' : 'person'
    objects.push(
      labObject(name, id, middle.x, middle.z, {
        up: mount === 'wall' ? 1.3 : mount === 'surface' ? TABLE.size.h : 0,
        ref: piece.category === 'figure' ? { type, id: type === 'agent' ? AGENT : PERSON } : null,
      }),
    )
    x += w + 1
    deepest = Math.max(deepest, d)
  }
  return { objects, walls }
}

const rooms = ROOMS.map(([category, name, floor], i) => {
  const [x, z] = [(i % COLUMNS) * WIDE, Math.floor(i / COLUMNS) * DEEP]
  return {
    room: labRoom(category, name, floor, { x, z, w: WIDE, d: DEEP }),
    ...arrange(
      PIECES.filter((piece) => piece.category === category),
      x,
      z,
    ),
  }
})

/** Everything in the catalogue. */
export const piecesScene: LabScene = {
  plan: labPlan('Catálogo de piezas', {
    rooms: rooms.map(({ room }) => room),
    walls: [
      labWall('fondo', [0, 0, COLUMNS * WIDE, 0]),
      labWall('lado', [0, 0, 0, 3 * DEEP], { material: 'brick' }),
      ...rooms.flatMap(({ walls }) => walls),
    ],
    objects: rooms.flatMap(({ objects }) => objects),
  }),
  agents: [agentCard(AGENT, 'Agente')],
  people: [personCard(PERSON, 'Persona', DEFAULT_AVATAR)],
  departments: [],
  devices: [],
}
