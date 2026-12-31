import { arrangeOffice, type Floor } from '@office/contracts'
import { brisaNorte } from '@office/testkit'
import { describe, expect, it } from 'vitest'
import { seatOf, spotFor } from '../src/geometry/places.ts'
import { type FloorPoint, toWorld } from '../src/geometry/world.ts'
import { COMFORT, distanceToNearest, FIGURE_RADIUS, navGrid, obstaclesOf } from '../src/nav/grid.ts'
import { findPath } from '../src/nav/path.ts'
import { regionsFrom, standAt } from '../src/nav/spots.ts'
import { door, floorOf, object, room, wall, windowAt } from './floors.ts'

/** Every couple of centimetres along a path. */
function* walk(path: readonly FloorPoint[]) {
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]] as [FloorPoint, FloorPoint]
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.02))
    for (let step = 0; step <= steps; step++) {
      yield { x: a.x + ((b.x - a.x) * step) / steps, z: a.z + ((b.z - a.z) * step) / steps }
    }
  }
}
const lengthOf = (path: readonly FloorPoint[]) =>
  path.reduce((sum, p, i) => {
    const before = path[i - 1] ?? p
    return sum + Math.hypot(p.x - before.x, p.z - before.z)
  }, 0)

/** With the shoulders inside of something. The corners of the grid take a bit of the margin away. */
const isTight = (obstacles: ReturnType<typeof obstaclesOf>, point: FloorPoint) =>
  distanceToNearest(obstacles, point) < FIGURE_RADIUS - 0.09

/** Two rooms of 5 × 5 m side by side, with the wall in the middle at x = 5. */
const twoRooms = (openings: Parameters<typeof wall>[3] = {}, objects = [] as never[]) =>
  floorOf({
    rooms: [room('a', [0, 0, 10, 10]), room('b', [10, 0, 10, 10])],
    walls: [wall('medio', [10, 0], [10, 10], openings)],
    objects,
  })
const A = { x: 1.5, z: 4 }
const B = { x: 8.5, z: 4 }

describe('finding a way', () => {
  it('goes straight when nothing is in the way', () => {
    const path = findPath(navGrid(twoRooms()), A, { x: 4, z: 1 })
    expect(path).toEqual([A, { x: 4, z: 1 }])
  })

  it('goes through the door and keeps away from the wall', () => {
    const floor = twoRooms({ openings: [door(0.8)] })
    const path = findPath(navGrid(floor), A, B)
    if (!path) throw new Error('tendría que haber camino')
    expect(path[0]).toEqual(A)
    expect(path.at(-1)).toEqual(B)
    const crossing = [...walk(path)].find(({ x }) => x >= 5)
    expect(crossing?.z).toBeGreaterThan(0.8)
    expect(crossing?.z).toBeLessThan(1.7)
    for (const point of walk(path)) {
      expect(distanceToNearest(obstaclesOf(floor), point)).toBeGreaterThan(FIGURE_RADIUS - 0.09)
    }
  })

  it('says so when there is no way', () => {
    expect(findPath(navGrid(twoRooms()), A, B)).toBeNull()
  })

  it('does not go out of a window, through glass or into the street', () => {
    const wide = { widthMeters: 3 }
    expect(findPath(navGrid(twoRooms({ openings: [windowAt(1, wide)] })), A, B)).toBeNull()
    expect(findPath(navGrid(twoRooms({ material: 'glass' })), A, B)).toBeNull()
    const open = floorOf({ rooms: [room('a', [0, 0, 10, 10]), room('b', [12, 0, 10, 10])] })
    expect(findPath(navGrid(open), A, B)).toBeNull()
    expect(findPath(navGrid(open), A, { x: 5.5, z: 2 })).toBeNull()
  })

  it('does not fit through a crack', () => {
    const crack = twoRooms({ openings: [door(2, { widthMeters: 0.4 })] })
    expect(findPath(navGrid(crack), A, B)).toBeNull()
  })

  it('goes around the furniture', () => {
    const floor = floorOf({
      rooms: [room('a', [0, 0, 16, 10])],
      objects: [object('mesa', 'table.meeting-360', [8, 5], { rotation: 90 })],
    })
    const path = findPath(navGrid(floor), { x: 1, z: 2.5 }, { x: 7, z: 2.5 })
    if (!path) throw new Error('tendría que haber camino')
    expect(lengthOf(path)).toBeGreaterThan(6.5)
    expect(lengthOf(path)).toBeLessThan(9)
    for (const point of walk(path)) {
      expect(distanceToNearest(obstaclesOf(floor), point)).toBeGreaterThan(FIGURE_RADIUS - 0.09)
    }
  })

  it.each([0, 30, 45, 90, 135, 200])(
    'knows how much room is left by a table turned %i degrees',
    (rotation) => {
      const floor = floorOf({
        rooms: [room('a', [0, 0, 16, 16])],
        objects: [object('mesa', 'table.meeting-360', [8, 8], { rotation })],
      })
      const [grid, obstacles] = [navGrid(floor), obstaclesOf(floor)]
      let worst = 0
      for (let index = 0; index < grid.clearance.length; index++) {
        const [column, row] = [index % grid.columns, Math.floor(index / grid.columns)]
        const middle = {
          x: grid.minX + (column + 0.5) * grid.cell,
          z: grid.minZ + (row + 0.5) * grid.cell,
        }
        const real = Math.min(COMFORT, distanceToNearest(obstacles, middle))
        worst = Math.max(worst, Math.abs(real - (grid.clearance[index] ?? 0)))
      }
      expect(worst).toBeLessThan(0.001)
    },
  )

  it('gets up from its own chair, but not over the desk', () => {
    const floor = floorOf({
      rooms: [room('a', [0, 0, 12, 12])],
      objects: [
        object('mesa', 'desk.straight-160', [6, 6]),
        object('silla', 'chair.office', [6, 4.5]),
      ],
    })
    const seat = { x: 3, z: 2.25 }
    const path = findPath(navGrid(floor), seat, { x: 3, z: 5 })
    if (!path) throw new Error('tendría que haber camino')
    const desk = floorOf({ objects: [object('mesa', 'desk.straight-160', [6, 6])] })
    for (const point of walk(path)) {
      expect(distanceToNearest(obstaclesOf(desk), point)).toBeGreaterThan(FIGURE_RADIUS - 0.09)
    }
    // And back to it.
    expect(findPath(navGrid(floor), { x: 3, z: 5 }, seat)?.at(-1)).toEqual(seat)
  })
})

describe('where to stand', () => {
  const floor = floorOf({
    rooms: [room('a', [0, 0, 10, 10]), room('b', [10, 0, 10, 10])],
    walls: [wall('medio', [10, 0], [10, 10])],
    objects: [object('armario', 'cabinet.low-160', [5, 5])],
  })
  const grid = navGrid(floor)

  it('is exactly the place asked for when it is free', () => {
    expect(standAt(grid, { x: 1, z: 1 }, [])).toEqual({ x: 1, z: 1 })
  })

  it('is beside it when there is something there', () => {
    const onCabinet = standAt(grid, { x: 2.5, z: 2.5 }, [])
    if (!onCabinet) throw new Error('hay sitio de sobra')
    expect(distanceToNearest(obstaclesOf(floor), onCabinet)).toBeGreaterThan(FIGURE_RADIUS - 0.09)
    expect(Math.hypot(onCabinet.x - 2.5, onCabinet.z - 2.5)).toBeLessThan(0.9)
  })

  it('is on the same side of the wall as whoever is visited', () => {
    const beside = standAt(grid, { x: 5.4, z: 1 }, [], { x: 4.3, z: 1 })
    expect(beside?.x).toBeLessThan(5 - FIGURE_RADIUS)
    expect(beside?.x).toBeGreaterThan(4)
  })

  it('is not on top of somebody else', () => {
    const taken: FloorPoint[] = []
    for (let i = 0; i < 6; i++) {
      const spot = standAt(grid, { x: 2, z: 1 }, taken)
      if (!spot) throw new Error('hay sitio de sobra')
      for (const other of taken) {
        expect(Math.hypot(spot.x - other.x, spot.z - other.z)).toBeGreaterThan(0.5)
      }
      taken.push(spot)
    }
  })

  it('is nowhere when the room is full', () => {
    const cupboard = floorOf({
      rooms: [room('a', [0, 0, 2, 2])],
      objects: [object('nevera', 'kitchen.fridge', [1, 1])],
    })
    expect(standAt(navGrid(cupboard), { x: 0.5, z: 0.5 }, [])).toBeNull()
  })
})

/** A step inside of a door that gives to the street. `into` is the way in. */
function entranceOf(floor: Floor, id: string, into: FloorPoint): FloorPoint {
  const front = floor.walls.find(({ openings }) => openings.some((opening) => opening.id === id))
  const entrance = front?.openings.find((opening) => opening.id === id)
  if (!front || !entrance) throw new Error('sin entrada')
  const along = entrance.offsetMeters + entrance.widthMeters / 2
  return {
    x: toWorld(front.a.x) + (into.x === 0 ? along : into.x * 0.6),
    z: toWorld(front.a.z) + (into.z === 0 ? along : into.z * 0.6),
  }
}

/** The places to sit that nobody gets to from there, or only through something. */
function outOfReach(floor: Floor, from: FloorPoint) {
  const grid = navGrid(floor)
  const obstacles = obstaclesOf(floor)
  const seats = floor.objects.filter(({ piece }) => /^(chair|sofa)\./.test(piece))
  if (seats.length === 0) throw new Error('sin asientos no se comprueba nada')
  return seats.flatMap(({ id, position }) => {
    const seat = { x: toWorld(position.x), z: toWorld(position.z) }
    const path = findPath(grid, from, seat)
    // The last steps are over the seat itself, and a sofa is almost a metre deep.
    const isSitting = (p: FloorPoint) => Math.hypot(p.x - seat.x, p.z - seat.z) < 0.9
    const isBlocked = !path || [...walk(path)].some((p) => !isSitting(p) && isTight(obstacles, p))
    return isBlocked ? [id] : []
  })
}

describe('Brisa Norte', () => {
  const [floor] = brisaNorte.plan.floors
  if (!floor) throw new Error('sin planta')
  const grid = navGrid(floor)
  const obstacles = obstaclesOf(floor)
  const visits = brisaNorte.agents.flatMap((agent) =>
    [...brisaNorte.people, ...brisaNorte.agents.filter(({ id }) => id !== agent.id)].map(
      (host) => ({
        agent,
        host,
        type: 'jobTitle' in host ? ('person' as const) : ('agent' as const),
      }),
    ),
  )

  const hostAt = (type: 'person' | 'agent', id: string) => {
    const seat = seatOf(floor, type, id)
    if (!seat) throw new Error('todos tienen sitio')
    return { x: toWorld(seat.position.x), z: toWorld(seat.position.z) }
  }

  // It is a lot of ways, and with the computer busy they take more than the five seconds that Vitest gives.
  it('lets every agent visit everybody without crossing a wall or a table', {
    timeout: 30_000,
  }, () => {
    const lost: string[] = []
    const crossed: string[] = []
    for (const { agent, host, type } of visits) {
      const seat = spotFor(floor, agent.id, { kind: 'desk' })
      const wanted = spotFor(floor, agent.id, { kind: 'visiting', type, id: host.id })
      const spot =
        seat && wanted && standAt(grid, wanted, [], hostAt(type, host.id), regionsFrom(grid, seat))
      const path = seat && spot && findPath(grid, seat, spot)
      const name = `${agent.name} → ${host.name}`
      if (!path) {
        lost.push(name)
        continue
      }
      // The first steps are over its own chair.
      const isClose = (p: FloorPoint) => Math.hypot(p.x - seat.x, p.z - seat.z) < 0.7
      for (const point of walk(path)) {
        if (!isClose(point) && isTight(obstacles, point)) {
          crossed.push(name)
          break
        }
      }
    }
    expect({ lost, crossed }).toEqual({ lost: [], crossed: [] })
  })

  it('lets anybody walk from the entrance to every seat', () => {
    expect(outOfReach(floor, entranceOf(floor, 'p-entrada', { x: 0, z: -1 }))).toEqual([])
  })

  it('finds a way fast enough to do it in the middle of an animation', () => {
    const started = performance.now()
    for (let i = 0; i < 20; i++) findPath(grid, { x: 2.5, z: 1.5 }, { x: 19, z: 12 })
    expect((performance.now() - started) / 20).toBeLessThan(16)
  })
})

describe('an office arranged for any company', () => {
  /** The people in each department. The small ones are where there is least room for everything. */
  const companies: [sizes: number[], meetingRooms: number, kitchen: boolean][] = [
    [[1], 0, false],
    [[2], 0, false],
    [[3, 0], 0, false],
    [[4, 1], 1, false],
    [[5, 3], 0, true],
    [[8, 2, 6], 1, true],
    [[16, 1, 9, 4], 2, true],
  ]

  it.each(companies)('lets anybody walk to every seat with %j', (sizes, meetingRooms, kitchen) => {
    const [floor] = arrangeOffice({
      name: 'Cualquiera',
      orchestratorId: 'orquestador',
      departments: sizes.map((size, index) => ({
        departmentId: `departamento-${index}`,
        name: `Departamento ${index + 1}`,
        places: Array.from({ length: size }, () => null),
      })),
      meetingRooms,
      kitchen,
    }).floors
    if (!floor) throw new Error('sin planta')
    expect(outOfReach(floor, entranceOf(floor, 'entrada', { x: 1, z: 0 }))).toEqual([])
  })
})
