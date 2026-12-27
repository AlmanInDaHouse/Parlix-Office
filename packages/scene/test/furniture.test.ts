import {
  arrangeOffice,
  type Floor,
  OfficeOutline,
  OfficePlan,
  type PlanSubject,
  roomAreaSquareMeters,
} from '@office/contracts'
import { brisaNorte } from '@office/testkit'
import { describe, expect, it } from 'vitest'
import { COMPLAINTS } from './furniture.ts'

const complaints = Object.entries(COMPLAINTS)

describe('the example office', () => {
  it.each(complaints)('has no piece that %s', (_what, find) => {
    expect(find(brisaNorte.plan.floors[0] as Floor)).toEqual([])
  })
})

/** The same numbers every time, so a failure can be looked at. */
function dice(seed: number) {
  let state = seed
  return (from: number, to: number) => {
    state = (state * 48271) % 2147483647
    return from + (state % (to - from + 1))
  }
}

function anyCompany(seed: number): OfficeOutline {
  const roll = dice(seed + 1)
  let subjects = 0
  const place = (): PlanSubject | null => {
    const kind = (['person', 'person', 'agent', null] as const)[roll(0, 3)] ?? null
    return kind && { type: kind, id: `${kind}-${++subjects}` }
  }
  return {
    name: `Empresa ${seed}`,
    orchestratorId: roll(0, 4) === 0 ? null : 'orquestador',
    departments: Array.from({ length: roll(0, 9) }, (_, index) => ({
      departmentId: roll(0, 3) === 0 ? null : `departamento-${index}`,
      name: `Departamento ${index + 1}`,
      places: Array.from({ length: roll(0, 14) }, place),
    })),
    meetingRooms: roll(0, 3),
    kitchen: roll(0, 1) === 1,
  }
}

/** Where there is least room for everything: one or two rooms, and nothing else to stretch. */
const smallCompanies: OfficeOutline[] = Array.from({ length: 8 * 8 }, (_, n) => {
  const sizes = [Math.floor(n / 8), n % 8]
  return {
    name: `Pequeña de ${sizes.join(' + ')}`,
    orchestratorId: 'orquestador',
    departments: sizes.map((size, index) => ({
      departmentId: `departamento-${index}`,
      name: `Departamento ${index + 1}`,
      places: Array.from({ length: size }, () => null),
    })),
    meetingRooms: 0,
    kitchen: false,
  }
})

describe('an office arranged for any company', () => {
  const outlines = [
    ...Array.from({ length: 150 }, (_, seed) => anyCompany(seed)),
    ...smallCompanies,
  ]
  const companies = outlines.map((outline) => ({
    outline,
    floor: arrangeOffice(outline).floors[0] as Floor,
  }))
  /** Which companies something is wrong in, with their name to look at them again. */
  const wrong = (find: (company: (typeof companies)[number]) => unknown[]) =>
    companies.flatMap((company) => {
      const found = find(company)
      const name = company.outline.name
      return found.length > 0 ? [`${name}: ${JSON.stringify(found.slice(0, 3))}`] : []
    })

  it.each(complaints)('has no piece that %s', (_what, find) => {
    expect(wrong(({ floor }) => find(floor))).toEqual([])
  })

  it('is a plan like any other, up to the biggest company one can describe', () => {
    const company = (departments: number, places: number) => ({
      name: 'La mayor',
      orchestratorId: 'orquestador',
      departments: Array.from({ length: departments }, (_, d) => ({
        departmentId: `departamento-${d}`,
        name: 'Un nombre tan largo como admite el formato'.padEnd(80, '.'),
        places: Array.from({ length: places }, (_, p) => ({ type: 'person', id: `p-${d}-${p}` })),
      })),
      meetingRooms: 4,
      kitchen: true,
    })
    expect(
      [company(10, 16), ...outlines].flatMap((outline) => {
        const plan = arrangeOffice(OfficeOutline.parse(outline))
        return OfficePlan.safeParse(plan).error?.issues ?? []
      }),
    ).toEqual([])
    const bigger = [company(11, 16), company(10, 17)]
    expect(bigger.map((outline) => OfficeOutline.safeParse(outline).success)).toEqual([
      false,
      false,
    ])
  })

  it('gives a desk to everybody, and only one', () => {
    expect(
      wrong(({ outline, floor }) => {
        const asked = [
          ...(outline.orchestratorId ? [outline.orchestratorId] : []),
          ...outline.departments.flatMap(({ places }) => places.map((who) => who?.id ?? null)),
        ]
        const desks = floor.objects.filter(({ piece }) => piece.startsWith('desk.straight'))
        const seated = floor.objects.flatMap(({ ref }) => (ref ? [ref.id] : []))
        const wanted = asked.filter((id) => id !== null)
        const empty = outline.departments.flatMap(({ places }) => places).length - desks.length
        return [
          ...wanted.filter((id) => seated.filter((other) => other === id).length !== 1),
          ...seated.filter((id) => !wanted.includes(id)),
          ...(empty === 0 ? [] : [`${empty} mesas de menos`]),
        ]
      }),
    ).toEqual([])
  })

  it('has no hole between the rooms: together they fill the whole floor', () => {
    expect(
      wrong(({ floor }) => {
        const rects = floor.rooms.flatMap((room) => room.rects)
        const width = Math.max(...rects.map(({ x, w }) => x + w))
        const depth = Math.max(...rects.map(({ z, d }) => z + d))
        const used = floor.rooms.reduce((sum, room) => sum + roomAreaSquareMeters(room), 0)
        const missing = (width * depth) / 4 - used
        return missing === 0 ? [] : [missing]
      }),
    ).toEqual([])
  })

  it('lets one into every room from the corridor, and into the corridor from the street', () => {
    expect(
      wrong(({ floor }) => {
        const ways = floor.walls.flatMap(({ id, openings }) =>
          openings.filter(({ kind }) => kind !== 'window').map(() => id),
        )
        const rooms = floor.rooms.filter(({ id }) => id !== 'pasillo')
        const closed = rooms.filter(({ id }) => !ways.includes(`${id}-pasillo`))
        return [...closed.map(({ name }) => name), ...(ways.includes('w-oeste') ? [] : ['calle'])]
      }),
    ).toEqual([])
  })

  it('has light in every room where somebody works', () => {
    expect(
      wrong(({ floor }) => {
        const windows = floor.walls.flatMap(({ openings }) =>
          openings.filter(({ kind }) => kind === 'window').map(({ id }) => id),
        )
        return floor.rooms
          .filter(({ kind }) => kind !== 'common')
          .filter(({ id }) => !windows.some((name) => name.startsWith(`${id}-`)))
          .map(({ name }) => name)
      }),
    ).toEqual([])
  })
})
