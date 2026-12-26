import { describe, expect, it } from 'vitest'
import {
  checkOfficePlan,
  type Floor,
  floorBounds,
  type Opening,
  type Room,
  rectsConnect,
  roomAreaSquareMeters,
  roomAt,
  type Wall,
} from '../src/index.ts'

const room = (id: string, rects: Room['rects'], extra: Partial<Room> = {}): Room => ({
  id,
  name: id,
  kind: 'common',
  departmentId: null,
  rects,
  floor: 'oak',
  source: 'manual',
  ...extra,
})

const wall = (openings: Opening[]): Wall => ({
  id: 'w',
  a: { x: 0, z: 0 },
  b: { x: 10, z: 0 },
  thicknessMeters: 0.1,
  material: 'plaster',
  openings,
  source: 'manual',
})

const gap = (id: string, offsetMeters: number, widthMeters: number): Opening => ({
  kind: 'gap',
  id,
  offsetMeters,
  widthMeters,
  source: 'manual',
})

const floor = (content: Partial<Floor>): Floor => ({
  id: 'f0',
  name: 'Planta',
  level: 0,
  heightMeters: 2.7,
  rooms: [],
  walls: [],
  objects: [],
  ...content,
})

const codes = (content: Partial<Floor>) =>
  checkOfficePlan({ floors: [floor(content)] }).map((issue) => issue.code)

describe('checkOfficePlan', () => {
  it('lets rooms share an edge', () => {
    const rooms = [room('a', [{ x: 0, z: 0, w: 4, d: 4 }]), room('b', [{ x: 4, z: 0, w: 4, d: 4 }])]
    expect(codes({ rooms })).toEqual([])
  })

  it('accepts a U-shaped room whatever the order of its rectangles', () => {
    const left = { x: 0, z: 0, w: 2, d: 8 }
    const right = { x: 8, z: 0, w: 2, d: 8 }
    const bottom = { x: 2, z: 6, w: 6, d: 2 }
    expect(codes({ rooms: [room('u', [left, right, bottom])] })).toEqual([])
  })

  it('lets two openings touch but not overlap', () => {
    expect(codes({ walls: [wall([gap('a', 0, 1), gap('b', 1, 1)])] })).toEqual([])
    expect(codes({ walls: [wall([gap('a', 0, 1.2), gap('b', 1, 1)])] })).toEqual([
      'openings-overlap',
    ])
  })

  it('accepts an opening that ends exactly where the wall does', () => {
    expect(codes({ walls: [wall([gap('a', 4.1, 0.9)])] })).toEqual([])
  })

  it('refuses a window that goes through the ceiling', () => {
    const window: Opening = {
      kind: 'window',
      id: 'v',
      offsetMeters: 1,
      widthMeters: 1,
      heightMeters: 2,
      sillMeters: 0.9,
      source: 'manual',
    }
    expect(codes({ walls: [wall([window])] })).toEqual(['opening-too-tall'])
  })

  it('only lets department rooms have a department', () => {
    const boss = room('b', [{ x: 0, z: 0, w: 2, d: 2 }], { kind: 'boss', departmentId: 'dep' })
    expect(codes({ rooms: [boss] })).toEqual(['department-on-other-kind'])
  })

  it('finds an id repeated across floors', () => {
    const plan = { floors: [floor({ id: 'a' }), floor({ id: 'a' })] }
    expect(checkOfficePlan(plan).map((issue) => issue.code)).toEqual(['duplicate-id'])
  })
})

describe('plan geometry', () => {
  it('counts shared cells once', () => {
    const rects = [
      { x: 0, z: 0, w: 4, d: 4 },
      { x: 2, z: 2, w: 4, d: 4 },
    ]
    expect(roomAreaSquareMeters({ rects })).toBe(28 * 0.25)
  })

  it('does not join rectangles that touch at a corner', () => {
    expect(rectsConnect({ x: 0, z: 0, w: 1, d: 1 }, { x: 1, z: 1, w: 1, d: 1 })).toBe(false)
  })

  it('finds the room under a point, with the far edge belonging to the neighbour', () => {
    const rooms = [room('a', [{ x: 0, z: 0, w: 4, d: 4 }]), room('b', [{ x: 4, z: 0, w: 4, d: 4 }])]
    expect(roomAt({ rooms }, 3.9, 1)?.id).toBe('a')
    expect(roomAt({ rooms }, 4, 1)?.id).toBe('b')
    expect(roomAt({ rooms }, 9, 9)).toBeNull()
  })

  it('has no bounds when nothing is built', () => {
    expect(floorBounds(floor({}))).toBeNull()
  })
})
