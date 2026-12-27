import {
  type Floor,
  metersToTiles,
  type OfficePlan,
  type PlacedObject,
  type PlanSubject,
  type Room,
  roomAt,
} from '@office/contracts'
import type { AgentLive, OfficeSnapshot } from '@office/contracts/api'
import { pieceSpec } from '@office/scene/catalog'

/** Everything there is to know about an office: who is in it, live, and its plan if it has one. */
export interface Office {
  snapshot: OfficeSnapshot
  /** Null in a company that has not drawn any. Undefined while it has not come. */
  plan: OfficePlan | null | undefined
}
type Plan = Office['plan']

export interface Place {
  floor: Floor
  /** Null in a part of the floor that is no room. */
  room: Room | null
  /** What marks the exact spot. Without it, only the room is known. */
  object: PlacedObject | null
}

const collator = new Intl.Collator('es', { numeric: true })
export const byName = (a: { name: string }, b: { name: string }) => collator.compare(a.name, b.name)

export function findRoom(plan: Plan, id: string) {
  for (const floor of plan?.floors ?? []) {
    const room = floor.rooms.find((candidate) => candidate.id === id)
    if (room) return { floor, room, object: null }
  }
  return null
}

export function findObject(plan: Plan, isIt: (object: PlacedObject) => boolean) {
  for (const floor of plan?.floors ?? []) {
    const object = floor.objects.find(isIt)
    if (object) return { floor, object, room: roomOf(floor, object) }
  }
  return null
}

const roomOf = (floor: Floor, { roomId, position: { x, z } }: PlacedObject) =>
  floor.rooms.find(({ id }) => id === roomId) ?? roomAt(floor, x, z)

/** Where the desk of somebody is: the plan says it with their figure, sitting at it. */
export const seatOf = (plan: Plan, type: PlanSubject['type'], id: string) =>
  findObject(plan, ({ ref }) => ref?.type === type && ref.id === id)

/** Where an agent is, in words and on the plan. It is the same that the scene draws. */
export function whereIs(
  { agentId, place }: Pick<AgentLive, 'agentId' | 'place'>,
  { plan, snapshot }: Office,
): { how: string | null; place: Place | null } {
  if (place.kind === 'room') {
    const room = findRoom(plan, place.roomId)
    return { how: room ? null : 'En una sala que no está en la planta', place: room }
  }
  const isAtHome = place.kind === 'desk'
  const seat = isAtHome ? seatOf(plan, 'agent', agentId) : seatOf(plan, place.type, place.id)
  // Never «with» a person: what is known is where their desk is, and not whether they are there.
  const desk = isAtHome ? 'En su mesa' : `Junto a ${deskOf(place, snapshot)}`
  return { how: seat ? desk : `${desk}, todavía sin dibujar`, place: seat }
}

function deskOf({ type, id }: Pick<PlanSubject, 'type' | 'id'>, snapshot: OfficeSnapshot) {
  const name = nameOf({ type, id }, snapshot)
  return name ? `la mesa de ${name}` : 'otra mesa'
}

export const nameOf = ({ type, id }: Pick<PlanSubject, 'type' | 'id'>, snapshot: OfficeSnapshot) =>
  type === 'agent'
    ? snapshot.agents.find(({ agentId }) => agentId === id)?.name
    : snapshot.people.find(({ personId }) => personId === id)?.name

/** The agents that are in a room at this moment, also if they only came to somebody's desk. */
export const agentsIn = (room: Room, office: Office) =>
  office.snapshot.agents.filter((agent) => whereIs(agent, office).place?.room?.id === room.id)

/** From a chair to the middle of the desk that it faces, in tiles. */
const REACH = metersToTiles(0.75)
const isSeat = ({ ref }: PlacedObject) => ref?.type === 'agent' || ref?.type === 'person'

/** Whose desk is in a room: people and agents. */
export const seatsIn = (floor: Floor, room: Room) =>
  floor.objects
    .filter((object) => isSeat(object) && roomOf(floor, object)?.id === room.id)
    .flatMap(({ ref }) => ref ?? [])

/**
 * Whose desk or whose chair it is, or whose desk it is on. The plan does not write it down: it is who
 * sits at it. Nobody, if it is not part of any desk.
 */
export function usersOf(floor: Floor, object: PlacedObject): PlanSubject[] {
  const seats = floor.objects.filter(isSeat)
  const kind = pieceSpec(object.piece)?.category
  const at = (seat: PlacedObject) => distance(seat.position, object.position)
  const users =
    kind === 'seat'
      ? seats.filter((seat) => at(seat) < 0.5)
      : kind === 'desk'
        ? seats.filter((seat) => isOver(object, inFrontOf(seat)))
        : object.elevationMeters > 0
          ? onDesk(floor, object, seats)
              .sort((a, b) => at(a) - at(b))
              .slice(0, 1)
          : []
  return users.flatMap(({ ref }) => ref ?? [])
}

function onDesk(floor: Floor, object: PlacedObject, seats: PlacedObject[]) {
  const desk = floor.objects.find(
    (other) => pieceSpec(other.piece)?.category === 'desk' && isOver(other, object.position),
  )
  return desk ? seats.filter((seat) => isOver(desk, inFrontOf(seat))) : []
}

type Point = PlacedObject['position']
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z)
const turnOf = ({ rotation }: PlacedObject) => {
  const angle = (rotation * Math.PI) / 180
  return { sin: Math.sin(angle), cos: Math.cos(angle) }
}
function inFrontOf(seat: PlacedObject): Point {
  const { sin, cos } = turnOf(seat)
  return { x: seat.position.x + sin * REACH, z: seat.position.z + cos * REACH }
}
/** Whether a point of the floor is under it. */
function isOver(object: PlacedObject, { x, z }: Point) {
  const size = pieceSpec(object.piece)?.size
  if (!size) return false
  const { sin, cos } = turnOf(object)
  const [dx, dz] = [x - object.position.x, z - object.position.z]
  return (
    Math.abs(dx * cos - dz * sin) <= metersToTiles(size.w) / 2 &&
    Math.abs(dx * sin + dz * cos) <= metersToTiles(size.d) / 2
  )
}
