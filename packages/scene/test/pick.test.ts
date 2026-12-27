import { describe, expect, it } from 'vitest'
import { framePose, project, VIEW_ANGLES } from '../src/camera/rig.ts'
import { footprintOf } from '../src/geometry/footprint.ts'
import { worldBounds } from '../src/geometry/world.ts'
import { type FigureBox, pick } from '../src/input/pick.ts'
import { floorOf, object, room, wall } from './floors.ts'

const SIZE = { width: 1200, height: 800 }
const TO_CAMERA = { x: 1, z: 1 }
const floor = floorOf({
  rooms: [room('sala', [0, 0, 12, 10]), room('otra', [12, 0, 8, 10])],
  walls: [wall('medio', [12, 0], [12, 10])],
  objects: [
    object('mesa', 'desk.straight-160', [6, 5]),
    object('pantalla', 'device.monitor-27', [6, 5], { elevationMeters: 0.74 }),
    object('servidor', 'device.rack-42u', [16, 4], { ref: { type: 'device', id: 'srv-1' } }),
  ],
})
const footprints = floor.objects.map((each) => footprintOf(each, floor, TO_CAMERA))
const figures: FigureBox[] = [
  { type: 'agent', id: 'ada', x: 3, z: 1.4, top: 1.2 },
  { type: 'person', id: 'eva', x: 1, z: 4, top: 1.72 },
]

describe.each(['isometric', 'top'] as const)('pressing in the %s view', (view) => {
  const pose = framePose(worldBounds(floor), SIZE, VIEW_ANGLES[view])
  const pressAt = (x: number, y: number, z: number) => {
    const at = project(pose, SIZE, { x, y, z })
    return pick(pose, SIZE, at, { floor, footprints, figures })
  }

  it('finds agents and people by any part of their body', () => {
    expect(pressAt(3, 1.1, 1.4)).toEqual({ type: 'agent', id: 'ada' })
    expect(pressAt(1, 0.9, 4)).toEqual({ type: 'person', id: 'eva' })
    expect(pressAt(1, 1.6, 4)).toEqual({ type: 'person', id: 'eva' })
  })

  it('finds what is on top before what is under it', () => {
    expect(pressAt(3, 1.18, 2.5)).toEqual({ type: 'object', id: 'pantalla' })
    expect(pressAt(3.6, 0.74, 2.6)).toEqual({ type: 'object', id: 'mesa' })
  })

  it('gives the equipment by its own name when the plan says which one it is', () => {
    expect(pressAt(8, 2, 2)).toEqual({ type: 'device', id: 'srv-1' })
  })

  it('gives the room where there is only floor, and nothing outside', () => {
    expect(pressAt(5, 0, 4.5)).toEqual({ type: 'room', id: 'sala' })
    expect(pressAt(9, 0, 4.7)).toEqual({ type: 'room', id: 'otra' })
    expect(pressAt(-2, 0, 7)).toBeNull()
  })
})

it('helps the finger: a figure can be pressed a little outside when it is very small', () => {
  const far = { ...framePose(worldBounds(floor), SIZE, VIEW_ANGLES.isometric), zoom: 14 }
  const at = project(far, SIZE, { x: 1, y: 0.9, z: 4 })
  const near = { x: at.x + 9, y: at.y }
  expect(pick(far, SIZE, near, { floor, footprints, figures })).toEqual({
    type: 'person',
    id: 'eva',
  })
})
