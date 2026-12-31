import type { AgentLive } from '@office/contracts/api'
import { describe, expect, it } from 'vitest'
import { PIECES, pieceSpec } from '../src/catalog/index.ts'
import { Crowd, poseNow } from '../src/figures/Crowd.ts'
import { jointsOf } from '../src/figures/skeleton.ts'
import { distanceToNearest, obstaclesOf } from '../src/nav/grid.ts'
import { door, floorOf, object, room, wall } from './floors.ts'

const FRAME = 1 / 60
const agent = (id: string, extra: Partial<AgentLive> = {}): AgentLive => ({
  agentId: id,
  name: id,
  departmentId: null,
  orchestrator: false,
  color: '#3f9aa3',
  state: 'idle',
  place: { kind: 'desk' },
  slow: false,
  halted: false,
  detail: null,
  taskId: null,
  deadlineAt: null,
  since: '2026-12-27T09:00:00.000Z',
  ...extra,
})
const visiting = (id: string) => ({ kind: 'visiting' as const, type: 'person' as const, id })

/** An office with two rooms: agents in the first one, and a person in the other. */
const seat = (type: 'agent' | 'person', id: string, x: number, z: number) => [
  object(`${id}-mesa`, 'desk.straight-160', [x, z + 1.5]),
  object(`${id}-silla`, 'chair.office', [x, z]),
  object(`${id}-figura`, `avatar.${type}`, [x, z], { ref: { type, id } }),
]
const floor = floorOf({
  rooms: [room('a', [0, 0, 10, 10]), room('b', [10, 0, 10, 10])],
  walls: [wall('medio', [10, 0], [10, 10], { openings: [door(3.5)] })],
  objects: [
    ...seat('agent', 'uno', 3, 2),
    ...seat('agent', 'dos', 7, 2),
    ...seat('person', 'eva', 15, 4),
  ],
})

function office(...agents: AgentLive[]) {
  const crowd = new Crowd()
  crowd.setFloor(floor)
  crowd.setPeople([], agents)
  return crowd
}
const positionOf = (crowd: Crowd, id: string) => {
  const actor = crowd.actors.get(`agent:${id}`)
  if (!actor) throw new Error(`${id} no está`)
  return { x: actor.x, z: actor.z }
}
/** Lets time go by until nothing moves. Returns the seconds it took. */
function settle(crowd: Crowd, onFrame: () => void = () => {}) {
  for (let frame = 0; frame < 60 * 40; frame++) {
    if (!crowd.step(FRAME)) return frame * FRAME
    onFrame()
  }
  throw new Error('No se ha quedado quieta en 40 segundos')
}

describe('a crowd', () => {
  it('starts with everybody in their place, without walking there', () => {
    const crowd = office(agent('uno'))
    expect(positionOf(crowd, 'uno')).toEqual({ x: 1.5, z: 1 })
    expect(crowd.actors.has('person:eva')).toBe(true)
    // The plan has a chair for it, and nobody has said how it is: it is there, and it is not lit.
    expect(crowd.actors.get('agent:dos')?.look).toMatchObject({ light: null })
    expect(crowd.step(FRAME)).toBe(false)
  })

  describe('says with its body what the data says', () => {
    const [chair, desk] = [pieceSpec('chair.office'), pieceSpec('desk.straight-160')]
    /** Where its joints are once it is still, in metres and on its own axes: +z is where it looks. */
    const bodyOf = (state: AgentLive['state']) => {
      const crowd = office(agent('uno'))
      crowd.setPeople([], [agent('uno', { state, since: '2026-12-27T09:01:00.000Z' })])
      settle(crowd)
      const actor = crowd.actors.get('agent:uno')
      if (!actor) throw new Error('tendría que estar')
      return { actor, ...jointsOf(actor.look.build, poseNow(actor)) }
    }

    it('sits on the chair of its place', () => {
      const { actor, hips, knees } = bodyOf('idle')
      const seat = chair?.seat ?? 0
      expect(actor.sitting).toBe(1)
      expect(hips[0].y).toBeGreaterThan(seat)
      expect(hips[0].y).toBeLessThan(seat + 0.12)
      // The knees go forward, as in a chair, and not down.
      expect(knees[0].z).toBeGreaterThan(0.15)
    })

    it('puts its hands on the desk to work', () => {
      const { wrists } = bodyOf('working')
      const top = desk?.surface ?? 0
      // The desk is 75 cm in front of the chair, and half of its depth comes back.
      const edge = 0.75 - (desk?.size.d ?? 0) / 2
      for (const { y, z } of wrists) {
        expect(y).toBeGreaterThan(top)
        expect(y).toBeLessThan(top + 0.1)
        expect(z).toBeGreaterThan(edge)
      }
    })

    it('raises a hand over its head to ask for permission, and only then', () => {
      const highest = (state: AgentLive['state']) => {
        const { wrists, head } = bodyOf(state)
        return Math.max(wrists[0].y, wrists[1].y) - head.y
      }
      expect(highest('waiting_approval')).toBeGreaterThan(0)
      expect(highest('working')).toBeLessThan(0)
      expect(highest('waiting_person')).toBeLessThan(0)
    })
  })

  it.each(PIECES.filter(({ seat }) => seat !== null))(
    'sits on $id as high as the catalogue says, whether it is an agent or a person',
    ({ id, seat }) => {
      const crowd = new Crowd()
      crowd.setFloor(
        floorOf({
          rooms: [room('a', [0, 0, 10, 10])],
          objects: [
            object('uno-asiento', id, [3, 3]),
            object('uno-figura', 'avatar.agent', [3, 3], { ref: { type: 'agent', id: 'uno' } }),
            object('eva-asiento', id, [7, 7], { rotation: 90 }),
            object('eva-figura', 'avatar.person', [7, 7], {
              rotation: 90,
              ref: { type: 'person', id: 'eva' },
            }),
          ],
        }),
      )
      crowd.setPeople([], [agent('uno')])
      for (const who of ['agent:uno', 'person:eva']) {
        const actor = crowd.actors.get(who)
        if (!actor) throw new Error(`${who} no está`)
        const { hips } = jointsOf(actor.look.build, poseNow(actor))
        expect(actor.sitting, who).toBe(1)
        // The hip is in the middle of the body: a hand's breadth over what it sits on.
        expect(hips[0].y - (seat ?? 0), who).toBeGreaterThan(0.05)
        expect(hips[0].y - (seat ?? 0), who).toBeLessThan(0.12)
      }
    },
  )

  it('walks to whoever it visits, through the door, and comes back to the same spot', () => {
    const crowd = office(agent('uno'))
    const home = positionOf(crowd, 'uno')
    crowd.setPeople([], [agent('uno', { place: visiting('eva') })])
    const obstacles = obstaclesOf(floor).filter(({ kind }) => kind === 'wall')
    let last = home
    let crossed = false
    const seconds = settle(crowd, () => {
      const now = positionOf(crowd, 'uno')
      // No jumps: at most three and a bit metres per second.
      expect(Math.hypot(now.x - last.x, now.z - last.z)).toBeLessThan(3.4 * FRAME)
      expect(distanceToNearest(obstacles, now)).toBeGreaterThan(0.12)
      crossed ||= now.x > 5
      last = now
    })
    expect(crossed).toBe(true)
    expect(seconds).toBeLessThan(14)
    const there = positionOf(crowd, 'uno')
    expect(Math.hypot(there.x - 7.5, there.z - 2)).toBeLessThan(1.7)

    crowd.setPeople([], [agent('uno')])
    settle(crowd)
    expect(positionOf(crowd, 'uno')).toEqual(home)
  })

  it('changes its mind on the way without jumping', () => {
    const crowd = office(agent('uno'))
    crowd.setPeople([], [agent('uno', { place: visiting('eva') })])
    for (let i = 0; i < 90; i++) crowd.step(FRAME)
    const before = positionOf(crowd, 'uno')
    crowd.setPeople([], [agent('uno')])
    crowd.step(FRAME)
    const after = positionOf(crowd, 'uno')
    expect(before).not.toEqual({ x: 1.5, z: 1 })
    expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeLessThan(0.1)
  })

  it('makes room when two visit the same person', () => {
    const crowd = office(agent('uno'), agent('dos'))
    crowd.setPeople(
      [],
      ['uno', 'dos'].map((id) => agent(id, { place: visiting('eva') })),
    )
    settle(crowd)
    const [a, b] = [positionOf(crowd, 'uno'), positionOf(crowd, 'dos')]
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.5)
  })

  describe('never leaves two in the same spot', () => {
    const stands = (type: 'agent' | 'person', id: string, x: number, z: number) =>
      object(id, `avatar.${type}`, [x, z], { ref: { type, id } })
    /** Where people and agents stand, without a chair that would keep the others away. */
    const standing = floorOf({
      rooms: [room('sala', [0, 0, 16, 16]), room('otra', [16, 0, 8, 16])],
      objects: [
        stands('person', 'ana', 8, 8),
        // At a metre and a bit from Ana, just where whoever visits her would stand.
        stands('person', 'leo', 5.75, 8),
        stands('agent', 'uno', 2, 2),
        stands('agent', 'dos', 20, 8),
      ],
    })
    const names = ['uno', 'dos']
    const closest = (crowd: Crowd) => {
      const all = [...crowd.actors.values()]
      const pairs = all.flatMap((a, i) =>
        all.slice(i + 1).map((b) => Math.hypot(a.x - b.x, a.z - b.z)),
      )
      return Math.min(...pairs)
    }
    const send = (crowd: Crowd, places: Record<string, AgentLive['place']>) => {
      crowd.setPeople(
        [],
        names.map((id) => agent(id, { place: places[id] ?? { kind: 'desk' } })),
      )
      settle(crowd)
    }
    const inside = (roomId: string) => ({ kind: 'room' as const, roomId })
    const gathering = () => {
      const crowd = new Crowd()
      crowd.setFloor(standing)
      send(crowd, {})
      return crowd
    }

    it('when somebody is already standing in the middle of the room', () => {
      const crowd = gathering()
      send(crowd, { uno: inside('sala') })
      expect(closest(crowd)).toBeGreaterThan(0.6)
    })

    it('when whoever is visited has somebody beside them', () => {
      const crowd = gathering()
      send(crowd, { uno: visiting('ana') })
      expect(closest(crowd)).toBeGreaterThan(0.6)
    })

    it('when the place is of somebody who is out: it will be back', () => {
      const crowd = gathering()
      send(crowd, { dos: inside('sala') })
      send(crowd, { dos: inside('sala'), uno: inside('otra') })
      send(crowd, { uno: inside('otra') })
      expect(closest(crowd)).toBeGreaterThan(0.6)
    })
  })

  it('does not walk through the wall when there is no way: it is simply there', () => {
    const closed = floorOf({ ...floor, walls: [wall('medio', [10, 0], [10, 10])] })
    const crowd = new Crowd()
    crowd.setFloor(closed)
    crowd.setPeople([], [agent('uno')])
    crowd.setPeople([], [agent('uno', { place: visiting('eva') })])
    crowd.step(FRAME)
    expect(positionOf(crowd, 'uno').x).toBeGreaterThan(5)
  })

  it('with reduced motion everybody is where they have to be, at once', () => {
    const crowd = office(agent('uno'))
    crowd.still = true
    crowd.setPeople([], [agent('uno', { place: visiting('eva'), state: 'working' })])
    expect(crowd.step(FRAME)).toBe(false)
    expect(positionOf(crowd, 'uno').x).toBeGreaterThan(5)
  })

  it('when motion is reduced halfway, whoever was walking is already there', () => {
    const crowd = office(agent('uno'))
    crowd.setPeople([], [agent('uno', { place: visiting('eva') })])
    for (let i = 0; i < 60; i++) crowd.step(FRAME)
    expect(positionOf(crowd, 'uno').x).toBeLessThan(5)
    crowd.still = true
    expect(crowd.step(FRAME)).toBe(false)
    const there = positionOf(crowd, 'uno')
    expect(Math.hypot(there.x - 7.5, there.z - 2)).toBeLessThan(1.7)
  })

  it('types for a while when it starts to work, and then it is still', () => {
    const crowd = office(agent('uno'))
    crowd.setPeople([], [agent('uno', { state: 'working', since: '2026-12-27T09:01:00.000Z' })])
    expect(crowd.step(FRAME)).toBe(true)
    const seconds = settle(crowd)
    expect(seconds).toBeGreaterThan(3)
    expect(seconds).toBeLessThan(12)
    expect(positionOf(crowd, 'uno')).toEqual({ x: 1.5, z: 1 })
  })

  describe('when many leave at once', () => {
    const names = [...'abcdefghijkl']
    const hall = floorOf({
      rooms: [room('sala', [0, 0, 60, 16])],
      objects: [
        ...names.map((id, i) =>
          object(id, 'avatar.agent', [3 + 4 * i, 3], { ref: { type: 'agent', id } }),
        ),
        object('e', 'avatar.person', [56, 12], { ref: { type: 'person', id: 'eva' } }),
      ],
    })
    const everybodyAt = (place: AgentLive['place']) => names.map((id) => agent(id, { place }))
    const crowdOf = () => {
      const crowd = new Crowd()
      crowd.setFloor(hall)
      crowd.setPeople([], everybodyAt({ kind: 'desk' }))
      return crowd
    }
    const walking = (crowd: Crowd) => [...crowd.actors.values()].filter(({ way }) => way).length

    it('looks for one way in each frame, so that none of them takes long', () => {
      const crowd = crowdOf()
      crowd.setPeople([], everybodyAt(visiting('eva')))
      const leaving = names.map(() => {
        // Whoever has not left yet is still moving: there have to be more frames.
        expect(crowd.step(FRAME)).toBe(true)
        return walking(crowd)
      })
      expect(leaving).toEqual(names.map((_, i) => i + 1))
    })

    it('waits where it was, as it was', () => {
      const crowd = crowdOf()
      const last = crowd.actors.get('agent:l')
      const before = { ...last }
      crowd.setPeople([], everybodyAt(visiting('eva')))
      for (let i = 0; i < 5; i++) crowd.step(FRAME)
      expect(last).toMatchObject({ x: before.x, z: before.z, heading: before.heading })
      expect(last?.pose).toEqual(before.pose)
    })

    it('stays if it is told to come back before leaving', () => {
      const crowd = crowdOf()
      const last = crowd.actors.get('agent:l')
      const before = { x: last?.x, z: last?.z }
      crowd.setPeople([], everybodyAt(visiting('eva')))
      crowd.step(FRAME)
      crowd.setPeople([], everybodyAt({ kind: 'desk' }))
      settle(crowd)
      expect(last).toMatchObject(before)
      expect(last?.walked).toBe(0)
    })

    it('forgets whoever is taken away from the plan', () => {
      const crowd = crowdOf()
      crowd.setPeople([], everybodyAt(visiting('eva')))
      crowd.setFloor(floor)
      crowd.setPeople([], [agent('uno'), agent('dos')])
      expect(crowd.step(FRAME)).toBe(false)
    })
  })

  it('goes faster or slower with the clock, and stops with it', () => {
    const crowd = office(agent('uno'))
    crowd.setPeople([], [agent('uno', { place: visiting('eva') })])
    for (let i = 0; i < 60; i++) crowd.step(FRAME)
    const before = positionOf(crowd, 'uno')
    crowd.step(0)
    expect(positionOf(crowd, 'uno')).toEqual(before)
  })
})
