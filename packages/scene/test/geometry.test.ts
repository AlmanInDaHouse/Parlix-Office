import type { Floor, Wall } from '@office/contracts'
import { describe, expect, it } from 'vitest'
import { spotFor } from '../src/geometry/places.ts'
import { solidStretches } from '../src/parts/Walls.tsx'

const floor: Floor = {
  id: 'f',
  name: 'P',
  level: 0,
  heightMeters: 2.7,
  rooms: [
    {
      id: 'reuniones',
      name: 'Reuniones',
      kind: 'meeting',
      departmentId: null,
      rects: [{ x: 10, z: 0, w: 8, d: 6 }],
      floor: 'oak',
      source: 'manual',
    },
  ],
  walls: [],
  objects: [
    { id: 'a', ref: { type: 'agent', id: 'ag' }, x: 4, z: 6, rotation: 90 },
    { id: 'l', ref: { type: 'person', id: 'laura' }, x: 20, z: 6, rotation: 0 },
  ].map(({ x, z, ...object }) => ({
    ...object,
    ref: object.ref as { type: 'agent' | 'person'; id: string },
    piece: 'avatar.agent',
    position: { x, z },
    elevationMeters: 0,
    color: null,
    roomId: null,
    source: 'manual' as const,
  })),
}

describe('spotFor', () => {
  it('puts an agent at its own desk, in metres and radians', () => {
    expect(spotFor(floor, 'ag', { kind: 'desk' })).toEqual({ x: 2, z: 3, rotation: Math.PI / 2 })
  })

  it('stands beside the person it visits, not on top of them', () => {
    const spot = spotFor(floor, 'ag', { kind: 'visiting', type: 'person', id: 'laura' })
    expect(Math.hypot((spot?.x ?? 0) - 10, (spot?.z ?? 0) - 3)).toBeCloseTo(1.1)
  })

  it('goes to the middle of a room', () => {
    expect(spotFor(floor, 'ag', { kind: 'room', roomId: 'reuniones' })).toMatchObject({
      x: 7,
      z: 1.5,
    })
  })

  it('has nowhere to go when the plan does not have the place', () => {
    expect(spotFor(floor, 'nadie', { kind: 'desk' })).toBeNull()
    expect(spotFor(floor, 'ag', { kind: 'visiting', type: 'person', id: 'nadie' })).toBeNull()
  })
})

describe('solidStretches', () => {
  it('leaves doors and gaps open and windows closed', () => {
    const wall: Wall = {
      id: 'w',
      a: { x: 0, z: 0 },
      b: { x: 20, z: 0 },
      thicknessMeters: 0.1,
      material: 'plaster',
      source: 'manual',
      openings: [
        { kind: 'gap', id: 'g', offsetMeters: 6, widthMeters: 1, source: 'manual' },
        {
          kind: 'window',
          id: 'v',
          offsetMeters: 3,
          widthMeters: 1,
          heightMeters: 1,
          sillMeters: 1,
          source: 'manual',
        },
        {
          kind: 'door',
          id: 'd',
          offsetMeters: 1,
          widthMeters: 0.9,
          heightMeters: 2.1,
          leaf: 'single',
          hinge: 'start',
          opensTo: 'left',
          source: 'manual',
        },
      ],
    }
    expect(solidStretches(wall)).toEqual([
      [0, 1],
      [1.9, 6],
      [7, 10],
    ])
  })
})
