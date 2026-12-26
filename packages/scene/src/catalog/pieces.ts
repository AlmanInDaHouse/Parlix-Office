import type { PieceId, PlanSubject } from '@office/contracts'

/**
 * What every piece is and how big it is, in real metres. No Three.js in here: the editor palette, the
 * list view and the video scan (through catalog.json) need the measures, not the drawing.
 */
export interface PieceSpec {
  id: PieceId
  /** Shown in the palette and read aloud by screen readers. */
  name: string
  category: PieceCategory
  /** At rotation 0: `w` along x, `d` along z, `h` up. The origin is the centre of the base. */
  size: { w: number; d: number; h: number }
  mount: 'floor' | 'surface' | 'wall'
  /** Height of its top when other pieces can stand on it. */
  surface: number | null
  /** Height of the seat when someone can sit on it. They look towards +z, like the piece. */
  seat: number | null
  /** What it can stand for in the plan (`ref`). */
  stands: PlanSubject['type'] | null
  /** Whether people walk around it. */
  blocks: boolean
  /** Whether its main part admits another colour. */
  tintable: boolean
}

export const PIECE_CATEGORIES = {
  desk: 'Puestos de trabajo',
  seat: 'Asientos',
  table: 'Mesas',
  storage: 'Almacenaje',
  device: 'Equipos',
  kitchen: 'Cocina y descanso',
  decor: 'Plantas y decoración',
  light: 'Iluminación',
  figure: 'Personas y agentes',
} as const
export type PieceCategory = keyof typeof PIECE_CATEGORIES

type Extra = Partial<Omit<PieceSpec, 'id' | 'name' | 'category' | 'size'>>
const piece = (
  id: PieceId,
  name: string,
  category: PieceCategory,
  [w, d, h]: [number, number, number],
  extra: Extra = {},
): PieceSpec => ({
  id,
  name,
  category,
  size: { w, d, h },
  mount: 'floor',
  surface: null,
  seat: null,
  stands: null,
  blocks: true,
  tintable: false,
  ...extra,
})

const onTop = { mount: 'surface', blocks: false } as const
const onWall = { mount: 'wall', blocks: false } as const
const device = { stands: 'device' } as const

export const PIECES: readonly PieceSpec[] = [
  piece('desk.straight-120', 'Mesa de 120', 'desk', [1.2, 0.7, 0.74], {
    surface: 0.74,
    tintable: true,
  }),
  piece('desk.straight-140', 'Mesa de 140', 'desk', [1.4, 0.8, 0.74], {
    surface: 0.74,
    tintable: true,
  }),
  piece('desk.straight-160', 'Mesa de 160', 'desk', [1.6, 0.8, 0.74], {
    surface: 0.74,
    tintable: true,
  }),
  piece('desk.corner-160', 'Mesa en L', 'desk', [1.6, 1.6, 0.74], {
    surface: 0.74,
    tintable: true,
  }),
  piece('desk.bench-280', 'Bancada para cuatro', 'desk', [2.8, 1.6, 0.74], {
    surface: 0.74,
    tintable: true,
  }),
  piece('desk.boss-200', 'Mesa de despacho', 'desk', [2, 0.95, 0.75], {
    surface: 0.75,
    tintable: true,
  }),
  piece('desk.reception-240', 'Mostrador de recepción', 'desk', [2.4, 0.8, 1.1], {
    surface: 1.1,
    tintable: true,
  }),

  piece('chair.office', 'Silla de oficina', 'seat', [0.64, 0.64, 1], {
    seat: 0.47,
    tintable: true,
  }),
  piece('chair.executive', 'Sillón de despacho', 'seat', [0.7, 0.7, 1.2], {
    seat: 0.48,
    tintable: true,
  }),
  piece('chair.meeting', 'Silla de reuniones', 'seat', [0.56, 0.56, 0.82], {
    seat: 0.46,
    tintable: true,
  }),
  piece('stool.high', 'Taburete alto', 'seat', [0.4, 0.4, 0.78], { seat: 0.75, tintable: true }),
  piece('armchair.lounge', 'Butaca', 'seat', [0.8, 0.8, 0.78], { seat: 0.42, tintable: true }),
  piece('sofa.two', 'Sofá de dos plazas', 'seat', [1.6, 0.86, 0.78], {
    seat: 0.42,
    tintable: true,
  }),
  piece('sofa.three', 'Sofá de tres plazas', 'seat', [2.2, 0.9, 0.78], {
    seat: 0.42,
    tintable: true,
  }),

  piece('table.meeting-240', 'Mesa de reuniones para seis', 'table', [2.4, 1.2, 0.74], {
    surface: 0.74,
    tintable: true,
  }),
  piece('table.meeting-360', 'Mesa de reuniones para diez', 'table', [3.6, 1.3, 0.74], {
    surface: 0.74,
    tintable: true,
  }),
  piece('table.round-120', 'Mesa redonda', 'table', [1.2, 1.2, 0.74], {
    surface: 0.74,
    tintable: true,
  }),
  piece('table.high-160', 'Mesa alta', 'table', [1.6, 0.7, 1.05], {
    surface: 1.05,
    tintable: true,
  }),
  piece('table.coffee-100', 'Mesa baja', 'table', [1, 0.6, 0.4], { surface: 0.4, tintable: true }),

  piece('drawers.mobile', 'Cajonera con ruedas', 'storage', [0.42, 0.55, 0.6], { tintable: true }),
  piece('cabinet.low-160', 'Armario bajo', 'storage', [1.6, 0.45, 0.76], {
    surface: 0.76,
    tintable: true,
  }),
  piece('cabinet.tall-100', 'Armario alto', 'storage', [1, 0.45, 1.95], { tintable: true }),
  piece('shelf.open-100', 'Estantería', 'storage', [1, 0.35, 1.9], { tintable: true }),
  piece('locker.four', 'Taquillas', 'storage', [1.2, 0.5, 1.8], { tintable: true }),

  piece('device.monitor-27', 'Monitor de 27"', 'device', [0.62, 0.2, 0.52], {
    ...onTop,
    ...device,
  }),
  piece('device.monitor-dual', 'Dos monitores', 'device', [1.2, 0.24, 0.52], {
    ...onTop,
    ...device,
  }),
  piece('device.laptop', 'Portátil', 'device', [0.33, 0.3, 0.24], { ...onTop, ...device }),
  piece('device.tower', 'Ordenador de torre', 'device', [0.2, 0.45, 0.44], device),
  piece('device.phone', 'Teléfono de mesa', 'device', [0.2, 0.18, 0.12], { ...onTop, ...device }),
  piece('device.printer', 'Impresora multifunción', 'device', [0.62, 0.62, 1.12], device),
  piece('device.rack-42u', 'Armario de servidores', 'device', [0.6, 1, 2], device),
  piece('device.access-point', 'Punto wifi', 'device', [0.2, 0.05, 0.2], { ...onWall, ...device }),
  piece('device.screen-65', 'Pantalla de 65"', 'device', [1.45, 0.08, 0.84], {
    ...onWall,
    ...device,
  }),

  piece('kitchen.counter-240', 'Encimera con fregadero', 'kitchen', [2.4, 0.65, 0.9], {
    surface: 0.9,
    tintable: true,
  }),
  piece('kitchen.coffee-machine', 'Cafetera', 'kitchen', [0.34, 0.44, 0.42], onTop),
  piece('kitchen.fridge', 'Nevera', 'kitchen', [0.6, 0.66, 1.86]),
  piece('kitchen.water-cooler', 'Fuente de agua', 'kitchen', [0.32, 0.34, 1.1]),

  piece('plant.small', 'Planta de mesa', 'decor', [0.22, 0.22, 0.32], onTop),
  piece('plant.medium', 'Planta mediana', 'decor', [0.5, 0.5, 0.95]),
  piece('plant.large', 'Planta grande', 'decor', [0.75, 0.75, 1.7]),
  piece('decor.rug-300', 'Alfombra', 'decor', [3, 2, 0.012], { blocks: false, tintable: true }),
  piece('decor.screen-160', 'Panel separador', 'decor', [1.6, 0.05, 1.35], { tintable: true }),
  piece('decor.booth', 'Cabina para llamadas', 'decor', [1.05, 1.05, 2.2], { tintable: true }),
  piece('decor.whiteboard-180', 'Pizarra', 'decor', [1.8, 0.06, 1.2], onWall),
  piece('decor.picture-90', 'Cuadro', 'decor', [0.9, 0.04, 0.6], { ...onWall, tintable: true }),
  piece('decor.coat-stand', 'Perchero', 'decor', [0.45, 0.45, 1.75]),
  piece('decor.bin', 'Papelera', 'decor', [0.28, 0.28, 0.38], { blocks: false }),

  piece('lamp.desk', 'Flexo', 'light', [0.2, 0.42, 0.46], onTop),
  piece('lamp.floor', 'Lámpara de pie', 'light', [0.4, 0.4, 1.65]),

  piece('avatar.person', 'Persona', 'figure', [0.5, 0.35, 1.72], {
    stands: 'person',
    blocks: false,
  }),
  piece('avatar.agent', 'Agente', 'figure', [0.46, 0.4, 1.3], { stands: 'agent', blocks: false }),
]

const byId = new Map(PIECES.map((spec) => [spec.id, spec]))

/** Null for a piece this version does not know: it is drawn as a plain box and never lost. */
export const pieceSpec = (id: PieceId): PieceSpec | null => byId.get(id) ?? null
