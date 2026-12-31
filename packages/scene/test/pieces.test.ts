import { describe, expect, it } from 'vitest'
import { PIECES, type PieceSpec } from '../src/catalog/index.ts'
import { LAYER } from '../src/light/SkyVolume.ts'
import { DRAWINGS } from '../src/pieces/drawings/index.ts'
import { drawingOf } from '../src/pieces/registry.ts'
import { specOf } from '../src/pieces/specs.ts'
import { type Face, facesOf, fightsOf, firstAlong, topAt } from './faces.ts'

const furniture = PIECES.filter((piece) => piece.category !== 'figure')
const drawn = new Map(
  furniture.map((spec) => {
    const drawing = drawingOf(spec.id)
    const faces = facesOf(drawing)
    return [spec.id, { drawing, faces, points: faces.flatMap((face) => face.corners) }] as const
  }),
)
const of = ({ id }: PieceSpec) =>
  drawn.get(id) ?? { drawing: { solids: [] }, faces: [], points: [] }

/** Evenly spread over a piece, away from its edges. */
function spread({ w, d }: { w: number; d: number }, parts: number): [number, number][] {
  return Array.from({ length: parts * parts }, (_, i) => [
    (((i % parts) + 0.5) / parts - 0.5) * w,
    ((Math.floor(i / parts) + 0.5) / parts - 0.5) * d,
  ])
}

/** How much of what is seen of a piece, from the front, from its left hand and from above, is so. */
function shareSeen(spec: PieceSpec, isSo: (face: Face) => boolean) {
  const { w, d, h } = spec.size
  const { faces } = of(spec)
  const views = [
    { axis: 0, area: d * h, at: (s: number, t: number) => [s * h, (t - 0.5) * d] },
    { axis: 1, area: w * d, at: (s: number, t: number) => [(s - 0.5) * w, (t - 0.5) * d] },
    { axis: 2, area: w * h, at: (s: number, t: number) => [(s - 0.5) * w, t * h] },
  ] as const
  let [seen, so] = [0, 0]
  for (const { axis, area, at } of views) {
    for (let i = 0; i < 400; i++) {
      // Spread without rows or columns: a grid would always fall on the same side of a slat.
      const [p = 0, q = 0] = at((i * 0.7548776662) % 1, (i * 0.5698402909) % 1)
      const hit = firstAlong(faces, axis, 1, p, q)
      if (!hit) continue
      seen += area
      if (isSo(hit.face)) so += area
    }
  }
  return so / seen
}

describe('the drawing of every piece', () => {
  it.each(furniture)('$id exists, and it is not a box', (spec) => {
    expect(DRAWINGS[spec.id]).toBeDefined()
    const corners = new Set(of(spec).points.map(({ at }) => at.map((v) => v.toFixed(3)).join()))
    expect(corners.size).toBeGreaterThan(24)
    // Nor one with its edges rounded: of a real thing one sees at least two materials, or two colours.
    const looks = new Set<string>()
    shareSeen(spec, ({ look }) => looks.add(look).size > 0)
    expect(looks.size).toBeGreaterThan(1)
  })

  it.each(furniture)(
    '$id goes from the outside in: what is covered is not painted first',
    (spec) => {
      const { drawing, faces } = of(spec)
      for (const { material } of drawing.solids) {
        for (const axis of [0, 1, 2] as const) {
          for (const sense of [1, -1]) {
            const places = faces
              .filter((face) => face.material === material && face.outwards[axis] * sense > 0.9999)
              .map(({ corners: [a, b, c] }) => (sense * (a.at[axis] + b.at[axis] + c.at[axis])) / 3)
            const late = places.filter((place, i) => place > (places[i - 1] ?? place) + 0.003)
            expect(late, `${material}, ${sense > 0 ? '+' : '-'}${'xyz'[axis]}`).toEqual([])
          }
        }
      }
    },
  )

  it('belongs to a piece of the catalogue', () => {
    const known = new Set(furniture.map(({ id }) => id))
    expect(Object.keys(DRAWINGS).filter((id) => !known.has(id))).toEqual([])
  })

  it.each(furniture)('$id takes the room that the catalogue says, on every side', (spec) => {
    const { w, d, h } = spec.size
    const sides = [
      [0, -w / 2, w / 2],
      [1, 0, h],
      [2, -d / 2, d / 2],
    ] as const
    for (const [axis, from, to] of sides) {
      const values = of(spec).points.map(({ at }) => at[axis])
      const [low, high] = [
        values.reduce((a, b) => Math.min(a, b)),
        values.reduce((a, b) => Math.max(a, b)),
      ]
      expect(Math.abs(low - from), `${'xyz'[axis]} desde`).toBeLessThan(0.02)
      expect(Math.abs(high - to), `${'xyz'[axis]} hasta`).toBeLessThan(0.02)
      expect(Math.abs(high - low - (to - from)), `${'xyz'[axis]} en total`).toBeLessThan(0.02)
    }
  })

  it('touches what it stands on: nothing floats', () => {
    for (const spec of furniture.filter(({ mount }) => mount !== 'wall')) {
      const low = of(spec).points.reduce((least, { at }) => Math.min(least, at[1]), 1)
      expect(Math.abs(low), spec.id).toBeLessThan(0.002)
    }
  })

  it('is never taller than the volume that knows how much light reaches each thing', () => {
    const top = LAYER.first + (LAYER.count - 1) * LAYER.step
    for (const { id, size } of furniture) expect(size.h, id).toBeLessThan(top)
  })

  it('is a plain box for a piece from another version, and takes its colour', () => {
    expect(specOf('chair.from-the-future').size).toEqual({ w: 0.6, d: 0.6, h: 0.6 })
    const faces = facesOf(drawingOf('chair.from-the-future'))
    expect(faces).toHaveLength(12)
    expect(faces.every(({ corners }) => corners.every(({ tint }) => tint === 1))).toBe(true)
  })

  it('is made of real numbers, and every corner looks somewhere', () => {
    for (const spec of furniture) {
      const bad = of(spec).points.filter(
        ({ at, normal }) =>
          !at.every(Number.isFinite) || Math.abs(Math.hypot(...normal) - 1) > 0.02,
      )
      expect(bad.length, spec.id).toBe(0)
    }
  })

  it('never has two colours in the same place, which would be seen as stripes', () => {
    for (const spec of furniture) expect(fightsOf(of(spec).faces), spec.id).toEqual([])
  })

  it('is drawn in few calls, and nobody pays for what is not seen', () => {
    for (const spec of furniture) {
      const { drawing, faces } = of(spec)
      expect(drawing.solids.length, spec.id).toBeLessThanOrEqual(4)
      expect(faces.length, spec.id).toBeLessThan(3000)
    }
  })
})

describe('what a piece promises', () => {
  it.each(furniture.filter(({ surface }) => surface !== null))(
    '$id has its top where it says, with nothing in the way',
    (spec) => {
      const { faces } = of(spec)
      const heights = spread(spec.size, 14).map(([x, z]) => topAt(faces, x, z))
      const surface = spec.surface ?? 0
      const flat = heights.filter((y) => y !== null && Math.abs(y - surface) < 0.006)
      // A corner is left free in a desk with a return, and in the counter there is a sink.
      expect(flat.length / heights.length).toBeGreaterThan(0.72)
      expect(Math.max(...heights.map((y) => y ?? 0))).toBeLessThan(surface + 0.006)
    },
  )

  it('leaves the sink of the counter open down to its bottom', () => {
    const counter = furniture.find(({ id }) => id === 'kitchen.counter-240') as PieceSpec
    const depths = spread(counter.size, 40).map(([x, z]) => {
      return (counter.surface ?? 0) - (topAt(of(counter).faces, x, z) ?? 0)
    })
    const inside = depths.filter((depth) => depth > 0.01)
    expect(inside.length).toBeGreaterThan(20)
    expect(Math.min(...inside)).toBeGreaterThan(0.15)
  })

  it.each(furniture.filter(({ seat }) => seat !== null))(
    '$id has its seat where it says, and its back behind',
    (spec) => {
      const { faces, points } = of(spec)
      const seat = spec.seat ?? 0
      for (const [x, z] of [
        [0, 0.05],
        [-0.12, 0.1],
        [0.12, 0.1],
      ] as const) {
        const top = topAt(faces, x + (spec.id === 'sofa.two' ? 0.3 : 0), z)
        expect(Math.abs((top ?? 0) - seat)).toBeLessThan(0.03)
      }
      if (spec.id === 'stool.high') return
      const back = points.filter(({ at }) => at[1] > seat + 0.27 && Math.abs(at[0]) < 0.2)
      expect(back.length).toBeGreaterThan(0)
      expect(Math.max(...back.map(({ at }) => at[2]))).toBeLessThan(0.02)
    },
  )

  it('shows its doors, its drawers and its handles to the front', () => {
    const fronts = furniture.filter(
      ({ id, category }) =>
        category === 'storage' || ['kitchen.fridge', 'device.printer', 'decor.booth'].includes(id),
    )
    expect(fronts.length).toBeGreaterThan(6)
    for (const spec of fronts) {
      const { w, h } = spec.size
      const relief = (sense: 1 | -1) =>
        new Set(
          Array.from({ length: 900 }, (_, i) => {
            const [x, y] = [
              (((i % 30) + 0.5) / 30 - 0.5) * w,
              ((Math.floor(i / 30) + 0.5) / 30) * h,
            ]
            return firstAlong(of(spec).faces, 2, sense, x, y)?.value.toFixed(3)
          }),
        ).size
      expect(relief(1), spec.id).toBeGreaterThan(relief(-1))
    }
  })

  it('shows its screen to the front, with its top up', () => {
    const screens = furniture.filter(({ id }) => /monitor|laptop|screen-65|phone|printer/.test(id))
    expect(screens).toHaveLength(6)
    for (const spec of screens) {
      const screen = of(spec).drawing.solids.find(({ material }) => material === 'screen')
      const [normal, uv, position] = ['normal', 'uv', 'position'].map((name) =>
        screen?.geometry.getAttribute(name),
      )
      expect(position?.count, spec.id).toBeGreaterThan(0)
      for (let i = 0; i < (position?.count ?? 0); i++) {
        expect(normal?.getZ(i), spec.id).toBeGreaterThan(0.3)
        for (let j = 0; j < (position?.count ?? 0); j++) {
          // Of two corners of the same screen, the one with the top of the picture is higher.
          if (Math.floor(i / 4) !== Math.floor(j / 4)) continue
          if ((uv?.getY(i) ?? 0) <= (uv?.getY(j) ?? 0)) continue
          expect(position?.getY(i), spec.id).toBeGreaterThan(position?.getY(j) ?? 0)
        }
      }
    }
  })

  it('leaves free the corner of the desk with a return where one sits: at the back, on its left', () => {
    const desk = furniture.find(({ id }) => id === 'desk.corner-160') as PieceSpec
    const [x, z] = [desk.size.w / 4, desk.size.d / 4]
    const topOf = (across: number, along: number) => topAt(of(desk).faces, across, along)
    expect(topOf(-x, -z)).toBeNull()
    for (const [across, along] of [
      [x, -z],
      [x, z],
      [-x, z],
    ] as const) {
      expect(topOf(across, along)).toBeCloseTo(desk.surface ?? 0, 2)
    }
  })

  it('stands the desk lamp behind, with its light over what is in front', () => {
    const lamp = furniture.find(({ id }) => id === 'lamp.desk') as PieceSpec
    const { points } = of(lamp)
    const deep = (some: typeof points) => some.map(({ at }) => at[2])
    expect(Math.max(...deep(points.filter(({ at }) => at[1] < 0.02)))).toBeLessThan(0)
    expect(Math.min(...deep(points.filter(({ glow }) => glow === 'lamp')))).toBeGreaterThan(0)
  })

  it.each(furniture.filter(({ mount }) => mount === 'wall'))(
    '$id has a flat back to hang it from',
    (spec) => {
      const back = -spec.size.d / 2
      const behind = of(spec).faces.filter(({ corners }) =>
        corners.every(({ at }) => Math.abs(at[2] - back) < 0.001),
      )
      const area = behind.reduce((sum, face) => sum + face.area, 0)
      expect(area / (spec.size.w * spec.size.h)).toBeGreaterThan(0.15)
    },
  )
})

describe('another colour', () => {
  it('is taken only by the pieces that say so', () => {
    for (const spec of furniture) {
      expect(
        of(spec).points.some(({ tint }) => tint > 0),
        spec.id,
      ).toBe(spec.tintable)
    }
  })

  it.each(furniture.filter(({ tintable }) => tintable))(
    '$id takes it in its main part, and neither its legs nor its handles do',
    (spec) => {
      const { faces } = of(spec)
      const takesIt = ({ corners }: Face) => corners.every(({ tint }) => tint > 0)
      expect(shareSeen(spec, takesIt)).toBeGreaterThan(0.38)
      for (const { corners } of faces.filter(takesIt)) {
        for (const { metalness } of corners) expect(metalness).toBe(0)
      }
      // Something of it keeps its colour, and that is what tells one piece from another.
      if (spec.id !== 'decor.rug-300') expect(faces.every(takesIt)).toBe(false)
    },
  )
})

describe('at night', () => {
  it('lamps have something that gives light, and screens a picture', () => {
    for (const spec of furniture) {
      const isLamp = of(spec).points.some(({ glow }) => glow === 'lamp')
      expect(isLamp, spec.id).toBe(spec.category === 'light' || spec.id === 'decor.booth')
    }
  })

  it('the rack shows its machines and their pilot lights also from behind', () => {
    // The camera never goes round the office: a rack against a wall in front only shows its back.
    const rack = furniture.find(({ id }) => id === 'device.rack-42u') as PieceSpec
    const lights = of(rack).points.filter(({ glow }) => glow === 'pilot')
    expect(Math.max(...lights.map(({ at }) => at[2]))).toBeGreaterThan(0.4)
    expect(Math.min(...lights.map(({ at }) => at[2]))).toBeLessThan(-0.4)
    expect(of(rack).drawing.solids.some(({ material }) => material === 'perforated')).toBe(true)
  })
})
