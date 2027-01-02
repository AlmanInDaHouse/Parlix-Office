import { type Avatar, DEFAULT_AVATAR } from '@office/contracts'
import type { AgentLive } from '@office/contracts/api'
import {
  agentCard,
  type LabScene,
  labDesk,
  labGap,
  labObject,
  labPlan,
  labRoom,
  labWall,
  personCard,
} from './scene.ts'

/** One agent for each thing that can be happening to it (R4), with the same words as in real life. */
const STATES: [name: string, color: string, extra: Partial<AgentLive>][] = [
  ['Libre', '#8f7fb3', { state: 'idle' }],
  ['Trabaja', '#3f9aa3', { state: 'working', detail: 'Preparo la oferta de Hotel Miramar' }],
  [
    'Va lento',
    '#79a361',
    { state: 'working', slow: true, detail: 'Leo un contrato de 80 páginas' },
  ],
  [
    'Pide permiso',
    '#e07a4f',
    { state: 'waiting_approval', since: null, detail: 'Enviar la oferta por correo' },
  ],
  [
    'Espera',
    '#5f7fbf',
    { state: 'waiting_person', since: null, detail: 'Falta el teléfono del cliente' },
  ],
  ['Atascado', '#b56a8c', { state: 'stuck', detail: 'Sin latido desde hace 3 minutos' }],
  ['Sin presupuesto', '#a58a4a', { state: 'budget_stopped', detail: 'Tope diario de 2,00 €' }],
  ['Ha terminado', '#4f8f7a', { state: 'done', detail: 'Oferta enviada' }],
  ['Parado', '#6f7f8f', { state: 'working', halted: true, detail: 'Parado por Marta' }],
]

const LOOKS: Partial<Avatar>[] = [
  { hair: 'none', build: 'broad', skin: 'tone-6', top: 'tshirt', topColor: '#4d6a8a' },
  { hair: 'buzz', skin: 'tone-2', top: 'shirt', topColor: '#8a9a7b', glasses: true },
  { hair: 'short', skin: 'tone-3', top: 'sweater', topColor: '#c79a4a' },
  { hair: 'bob', skin: 'tone-1', top: 'blazer', topColor: '#3d4a5c', hairColor: '#7d7468' },
  { hair: 'long', build: 'slim', skin: 'tone-4', top: 'shirt', topColor: '#b5533c' },
  { hair: 'bun', build: 'slim', skin: 'tone-1', top: 'sweater', hairColor: '#a5642f' },
  { hair: 'curly', skin: 'tone-5', top: 'blazer', topColor: '#6b5a48', hairColor: '#241a16' },
]

const id = (index: number) => `estado-${index}`
const who = (index: number) => `persona-${index}`

/** Every state sitting at a desk, two of them on their feet, and people of every kind. */
export const statesScene: LabScene = {
  plan: labPlan('Estados', {
    rooms: [
      labRoom('mesas', 'Estados', 'oak', { x: 0, z: 0, w: 27, d: 17 }),
      labRoom('gente', 'Personas', 'carpet-grey', { x: 0, z: 17, w: 27, d: 8 }),
    ],
    walls: [
      labWall('fondo', [0, 0, 27, 0], { thicknessMeters: 0.24 }),
      labWall('izquierda', [0, 0, 0, 25], { thicknessMeters: 0.24 }),
      labWall('medio', [0, 17, 27, 17], { openings: [labGap('paso', 5.2, 1.6)] }),
    ],
    objects: [
      ...STATES.flatMap((_, i) =>
        labDesk(id(i), 4 + (i % 3) * 7, 3.5 + Math.floor(i / 3) * 5, { type: 'agent', id: id(i) }),
      ),
      ...['de-pie-1', 'de-pie-2'].flatMap((agent, i) =>
        labDesk(agent, 24.5, 3.5 + i * 5, { type: 'agent', id: agent }),
      ),
      ...LOOKS.map((_, i) =>
        labObject(`${who(i)}-figura`, 'avatar.person', 3 + i * 3.25, i % 2 === 0 ? 19.5 : 21, {
          ref: { type: 'person', id: who(i) },
          rotation: 45,
        }),
      ),
      labObject('sin-ficha', 'avatar.person', 25, 21, {
        ref: { type: 'person', id: 'sin-ficha' },
        rotation: 45,
      }),
    ],
  }),
  agents: [
    ...STATES.map(([name, color, extra], i) => agentCard(id(i), name, { color, ...extra })),
    // It takes the card, comes back and waits at its own desk: nobody stands next to a person counting
    // how long they take.
    agentCard('de-pie-1', 'Orquestador', {
      orchestrator: true,
      color: '#e0a11b',
      state: 'working',
      place: { kind: 'visiting', type: 'person', id: who(3) },
      detail: 'Dejo una tarjeta para Laura',
    }),
    agentCard('de-pie-2', 'De visita', {
      color: '#3f9aa3',
      state: 'working',
      place: { kind: 'visiting', type: 'agent', id: id(4) },
      detail: 'Le paso el trabajo',
    }),
  ],
  people: LOOKS.map((look, i) =>
    personCard(who(i), `Persona ${i + 1}`, { ...DEFAULT_AVATAR, ...look }),
  ),
  departments: [],
  devices: [],
}
