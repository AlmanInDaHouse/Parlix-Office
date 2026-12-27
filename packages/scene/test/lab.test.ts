import { OfficePlan, roomContains, TILE_METERS } from '@office/contracts'
import { brisaNorte } from '@office/testkit'
import { describe, expect, it } from 'vitest'
import { furnish } from '../lab/furnish.ts'
import { loadScene, nextActivity, piecesScene, statesScene } from '../lab/index.ts'
import { PIECES, pieceSpec } from '../src/catalog/index.ts'
import { footprintOf } from '../src/geometry/footprint.ts'
import { STATUS, statusOf } from '../src/status.ts'

describe('the furnished office of the lab', () => {
  const plan = furnish(brisaNorte.plan)
  const [floor] = plan.floors
  if (!floor) throw new Error('sin planta')

  it('is a valid plan that only uses pieces of the catalogue', () => {
    expect(OfficePlan.safeParse(plan).error?.issues ?? []).toEqual([])
    expect(floor.objects.filter(({ piece }) => !pieceSpec(piece))).toEqual([])
  })

  it('does not put two pieces that block the way in the same place', () => {
    const solid = floor.objects
      .map((object) => footprintOf(object, floor, { x: 1, z: 1 }))
      .filter(({ blocks }) => blocks)
      .map(({ object, x, z, rotation, w, d }) => {
        const turned = Math.abs(Math.sin(rotation)) > 0.5
        const [halfX, halfZ] = turned ? [d / 2, w / 2] : [w / 2, d / 2]
        // Chairs go under tables on purpose.
        return { id: object.id, x, z, halfX, halfZ, isChair: /chair|stool/.test(object.piece) }
      })
    const clashes = solid.flatMap((a, i) =>
      solid
        .slice(i + 1)
        .filter(
          (b) =>
            !a.isChair &&
            !b.isChair &&
            Math.abs(a.x - b.x) < a.halfX + b.halfX - 0.02 &&
            Math.abs(a.z - b.z) < a.halfZ + b.halfZ - 0.02,
        )
        .map((b) => `${a.id} con ${b.id}`),
    )
    expect(clashes).toEqual([])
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

  it('never have somebody waiting for a person next to that person', () => {
    let agents = loadScene.agents
    for (let turn = 0; turn < 12; turn++) {
      agents = nextActivity(loadScene, agents, turn, 7).agents
      const waiting = [...agents, ...statesScene.agents].filter((a) => a.state === 'waiting_person')
      expect(waiting.every(({ place }) => place.kind === 'desk')).toBe(true)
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
