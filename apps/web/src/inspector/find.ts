import type { Floor, PlacedObject, Room } from '@office/contracts'
import type { AgentLive, DeviceCard, PersonCard } from '@office/contracts/api'
import { pieceSpec } from '@office/scene/catalog'
import type { Thing } from '../address.ts'
import { findObject, findRoom, type Office, type Place, seatOf, whereIs } from './places.ts'

/** Something that exists, with what is known of it. */
export type Found = { thing: Thing; name: string; place: Place | null } & (
  | { type: 'agent'; agent: AgentLive; how: string | null }
  | { type: 'person'; person: PersonCard }
  | { type: 'room'; floor: Floor; room: Room }
  | { type: 'object'; object: PlacedObject | null; device: DeviceCard | null; isDevice: boolean }
)

/** Null when it is not there: it has been taken out, or it never was. */
export function find(thing: Thing, office: Office): Found | null {
  const { snapshot, plan } = office
  const { type, id } = thing
  if (type === 'agent') {
    const agent = snapshot.agents.find(({ agentId }) => agentId === id)
    return agent ? { type, thing, name: agent.name, agent, ...whereIs(agent, office) } : null
  }
  if (type === 'person') {
    const person = snapshot.people.find(({ personId }) => personId === id)
    return person ? { type, thing, name: person.name, person, place: seatOf(plan, type, id) } : null
  }
  if (type === 'room') {
    const place = findRoom(plan, id)
    return place && { type, thing, name: place.room.name, place, ...place }
  }
  const place =
    type === 'device' ? seatOf(plan, type, id) : findObject(plan, (object) => object.id === id)
  const about = place?.object.ref
  // The figure of somebody is that somebody, and what stands for a device is that device.
  if (about && about.type !== type) return find(about, office)
  const device =
    snapshot.devices.find(({ deviceId }) => type === 'device' && deviceId === id) ?? null
  if (!place && !device) return null
  const piece = place && pieceSpec(place.object.piece)
  return {
    type: 'object',
    thing,
    name: device?.name ?? piece?.name ?? 'Pieza fuera de catálogo',
    place,
    object: place?.object ?? null,
    device,
    isDevice: type === 'device' || piece?.category === 'device',
  }
}

/** What to say when it is not there. Of a person, that they have no record: not that they are not in. */
export function goneText(type: Thing['type'], name?: string) {
  switch (type) {
    case 'agent':
      return name ? `El agente «${name}» ya no existe.` : 'Ese agente no existe, o ya no.'
    case 'person':
      return name ? `La ficha de ${name} ya no existe.` : 'Esa ficha no existe, o ya no.'
    case 'room':
      return name
        ? `La sala «${name}» ya no está en la planta.`
        : 'Esa sala no está en la planta, o ya no.'
    default:
      return name ? `«${name}» ya no está en la planta.` : 'Eso no está en la planta, o ya no.'
  }
}
