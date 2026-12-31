import { brisaNorte } from '@office/testkit'
import { Box3 } from 'three'
import { describe, expect, it } from 'vitest'
import { worldBounds } from '../src/geometry/world.ts'
import { buildShell, buildSlab } from '../src/shell/buildShell.ts'
import { door, floorOf, room, wall } from './floors.ts'

const [floor] = brisaNorte.plan.floors
if (!floor) throw new Error('Brisa Norte no tiene plantas')

describe('the building of the example office', () => {
  const shell = buildShell(floor, { x: 1, z: 1 })

  it('is drawn in a handful of pieces, however many walls it has', () => {
    expect(shell.solid.map(({ material }) => material).sort()).toEqual(['oak', 'paint'])
    expect(shell.floors.length).toBeLessThanOrEqual(new Set(floor.rooms.map((r) => r.floor)).size)
    expect(shell.glass).not.toBeNull()
    expect(shell.swings).not.toBeNull()
  })

  it('stays within its walls', () => {
    const { center, width, depth } = worldBounds(floor)
    for (const { geometry } of [...shell.solid, ...shell.floors]) {
      const box = new Box3().setFromBufferAttribute(geometry.getAttribute('position') as never)
      expect(box.min.x).toBeGreaterThan(center[0] - width / 2 - 0.3)
      expect(box.max.x).toBeLessThan(center[0] + width / 2 + 0.3)
      expect(box.min.z).toBeGreaterThan(center[1] - depth / 2 - 1)
      expect(box.max.z).toBeLessThan(center[1] + depth / 2 + 1)
      expect(box.min.y).toBeGreaterThanOrEqual(0)
    }
  })
})

describe('buildSlab', () => {
  it('follows the outline of the rooms, below the floor', () => {
    const slab = buildSlab(floorOf({ rooms: [room('l', [0, 0, 10, 4], [0, 4, 4, 6])] }), 0.2, 0.1)
    slab?.computeBoundingBox()
    expect(slab?.boundingBox?.min.toArray()).toEqual([
      expect.closeTo(-0.1),
      expect.closeTo(-0.2),
      expect.closeTo(-0.1),
    ])
    expect(slab?.boundingBox?.max.y).toBeCloseTo(0)
    expect(slab?.boundingBox?.max.z).toBeCloseTo(5.1)
  })

  it('has nothing to hold when there are no rooms', () => {
    expect(buildSlab(floorOf({}), 0.2, 0.1)).toBeNull()
    expect(
      buildShell(floorOf({ walls: [wall('w', [0, 0], [4, 0], { openings: [door(0.5)] })] }), {
        x: 1,
        z: 1,
      }).floors,
    ).toEqual([])
  })
})
