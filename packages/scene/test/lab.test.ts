import { OfficePlan, roomContains, TILE_METERS } from '@office/contracts'
import { type BufferGeometry, type InstancedMesh, Matrix4 } from 'three'
import { describe, expect, it } from 'vitest'
import { brisaNorteScene, loadScene, nextActivity, piecesScene, statesScene } from '../lab/index.ts'
import { PIECES, pieceSpec } from '../src/catalog/index.ts'
import { Cast } from '../src/figures/Cast.ts'
import { lookOfAgent } from '../src/figures/looks.ts'
import { createFigureMaterials } from '../src/figures/materials.ts'
import { posture } from '../src/figures/poses.ts'
import { footprintOf } from '../src/geometry/footprint.ts'
import { createOfficeLight } from '../src/light/shading.ts'
import { drawingOf } from '../src/pieces/registry.ts'
import { STATUS, statusOf } from '../src/status.ts'

describe('the example office in the lab', () => {
  it('is a valid plan, with every device of the inventory in its object', () => {
    const { plan, devices } = brisaNorteScene
    expect(OfficePlan.safeParse(plan).error?.issues ?? []).toEqual([])
    const placed = plan.floors.flatMap(({ objects }) =>
      objects.flatMap(({ ref }) => (ref?.type === 'device' ? [ref.id] : [])),
    )
    expect(placed.sort()).toEqual(devices.map(({ deviceId }) => deviceId).sort())
  })
})

describe('the other scenes of the lab', () => {
  it.each([
    ['pieces', piecesScene],
    ['states', statesScene],
    ['load', loadScene],
  ])('%s is a valid plan', (_name, { plan }) => {
    expect(OfficePlan.safeParse(plan).error?.issues ?? []).toEqual([])
  })

  it('show every piece of the catalogue and every state', () => {
    const shown = new Set(piecesScene.plan.floors[0]?.objects.map(({ piece }) => piece))
    expect(PIECES.filter(({ id }) => !shown.has(id))).toEqual([])
    const states = new Set(statesScene.agents.map((agent) => statusOf(agent).key))
    expect([...states].sort()).toEqual(Object.keys(STATUS).sort())
    expect(statesScene.agents.some(({ slow }) => slow)).toBe(true)
  })

  it.each([
    ['pieces', piecesScene],
    ['states', statesScene],
    ['load', loadScene],
  ])('%s keeps everything inside the building and nothing in the air', (_name, { plan }) => {
    const [floor] = plan.floors
    if (!floor) throw new Error('sin planta')
    const prints = floor.objects.map((object) => footprintOf(object, floor, { x: 1, z: 1 }))
    const isIn = ({ x, z, w, d, rotation }: (typeof prints)[number]) => {
      const isTurned = Math.abs(Math.sin(rotation)) > 0.5
      const [halfX, halfZ] = isTurned ? [d / 2, w / 2] : [w / 2, d / 2]
      return [-1, 1].every((i) =>
        [-1, 1].every((j) =>
          floor.rooms.some((room) =>
            roomContains(room, (x + i * halfX) / TILE_METERS, (z + j * halfZ) / TILE_METERS),
          ),
        ),
      )
    }
    expect(prints.filter((print) => !isIn(print)).map(({ object }) => object.id)).toEqual([])
    const floats = prints.filter(({ object, x, z, bottom }) => {
      if (pieceSpec(object.piece)?.mount !== 'surface') return false
      return !prints.some(
        (table) =>
          table.object !== object &&
          Math.abs(table.top - bottom) < 0.03 &&
          Math.hypot(table.x - x, table.z - z) < 1.5,
      )
    })
    expect(floats.map(({ object }) => object.id)).toEqual([])
  })

  it('ask for no more triangles than a laptop draws in time, with 300 pieces and 30 agents', () => {
    const trianglesOf = ({ index }: BufferGeometry) => (index?.count ?? 0) / 3
    const objects = loadScene.plan.floors[0]?.objects ?? []
    const pieces = objects.filter(({ piece }) => pieceSpec(piece)?.category !== 'figure')
    expect(pieces.length).toBeGreaterThanOrEqual(300)
    expect(loadScene.agents).toHaveLength(30)
    const furniture = pieces.flatMap(({ piece }) => drawingOf(piece).solids)
    expect(furniture.reduce((sum, { geometry }) => sum + trianglesOf(geometry), 0)).toBeLessThan(
      180_000,
    )
    const cast = new Cast(createFigureMaterials(createOfficeLight()))
    const look = lookOfAgent(loadScene.agents[0])
    cast.begin()
    cast.draw(look, posture(look.build, { seat: null, desk: null }, 'rest'), new Matrix4(), 1)
    cast.end()
    const parts = cast.group.children as InstancedMesh[]
    expect(
      parts.reduce((sum, { geometry, count }) => sum + count * trianglesOf(geometry), 0),
    ).toBeLessThan(3_400)
  })

  it('never have somebody waiting for a person next to that person', () => {
    let agents = loadScene.agents
    for (let turn = 0; turn < 12; turn++) {
      agents = nextActivity(loadScene, agents, turn, 7).agents
      const waiting = [...agents, ...statesScene.agents].filter((a) => a.state === 'waiting_person')
      expect(waiting.every(({ place }) => place.kind === 'desk')).toBe(true)
      expect(waiting.every(({ since }) => since === null)).toBe(true)
    }
  })

  it('measure with 30 agents and 300 objects, not with fewer', () => {
    const objects = loadScene.plan.floors[0]?.objects ?? []
    expect(loadScene.agents).toHaveLength(30)
    expect(objects.filter(({ piece }) => !piece.startsWith('avatar.'))).toHaveLength(300)
  })
})

describe('what happens in the lab', () => {
  it('moves all thirty agents at once, there and back, and nobody visits themselves', () => {
    const away = nextActivity(loadScene, loadScene.agents, 0, 30).agents
    for (const { agentId, place } of away) {
      expect(place.kind).toBe('visiting')
      expect(place).not.toMatchObject({ id: agentId })
    }
    const back = nextActivity(loadScene, away, 1, 30).agents
    expect(back.every(({ place }) => place.kind === 'desk')).toBe(true)
  })
})
