import type { Floor, OfficePlan, Opening, Room, Wall } from './office-plan.ts'
import { rectsConnect, rectsOverlap, wallLengthMeters } from './office-plan-geometry.ts'

export type PlanIssueCode =
  | 'duplicate-id'
  | 'duplicate-subject'
  | 'department-on-other-kind'
  | 'room-split'
  | 'rooms-overlap'
  | 'wall-empty'
  | 'wall-slanted'
  | 'opening-outside-wall'
  | 'opening-too-tall'
  | 'openings-overlap'
  | 'unknown-room'

export interface PlanIssue {
  code: PlanIssueCode
  /** Shown as is in the editor, hence in Spanish. */
  message: string
  path: (string | number)[]
  elementId: string
}

const EPSILON = 1e-6

/**
 * The rules a JSON Schema cannot express. The editor calls it to point at the problem and the
 * `OfficePlan` schema calls it to refuse the plan, so both always agree.
 */
export function checkOfficePlan(plan: Pick<OfficePlan, 'floors'>): PlanIssue[] {
  const issues: PlanIssue[] = []
  const seenIds = new Set<string>()
  const seenSubjects = new Set<string>()

  const claimId = (id: string, path: PlanIssue['path']) => {
    if (seenIds.has(id)) {
      issues.push({
        code: 'duplicate-id',
        message: `El identificador «${id}» está repetido`,
        path: [...path, 'id'],
        elementId: id,
      })
    }
    seenIds.add(id)
  }

  plan.floors.forEach((floor, f) => {
    const at = ['floors', f]
    claimId(floor.id, at)
    checkRooms(floor, at, claimId, issues)
    floor.walls.forEach((wall, w) => {
      checkWall(wall, floor, [...at, 'walls', w], claimId, issues)
    })
    checkObjects(floor, at, claimId, seenSubjects, issues)
  })
  return issues
}

type ClaimId = (id: string, path: PlanIssue['path']) => void

function checkRooms(floor: Floor, at: PlanIssue['path'], claimId: ClaimId, issues: PlanIssue[]) {
  floor.rooms.forEach((room, r) => {
    const path = [...at, 'rooms', r]
    claimId(room.id, path)
    if (room.kind !== 'department' && room.departmentId !== null) {
      issues.push({
        code: 'department-on-other-kind',
        message: `«${room.name}» no es una sala de departamento, así que no puede tener uno asignado`,
        path: [...path, 'departmentId'],
        elementId: room.id,
      })
    }
    if (!isConnected(room)) {
      issues.push({
        code: 'room-split',
        message: `«${room.name}» tiene partes separadas: sus rectángulos deben tocarse por un lado`,
        path: [...path, 'rects'],
        elementId: room.id,
      })
    }
    for (const other of floor.rooms.slice(0, r)) {
      if (other.rects.some((a) => room.rects.some((b) => rectsOverlap(a, b)))) {
        issues.push({
          code: 'rooms-overlap',
          message: `«${room.name}» se solapa con «${other.name}»`,
          path: [...path, 'rects'],
          elementId: room.id,
        })
      }
    }
  })
}

function isConnected(room: Room) {
  const [first, ...pending] = room.rects
  if (!first) return true
  const reached = [first]
  for (let i = 0; i < reached.length; i++) {
    const current = reached[i]
    if (!current) continue
    for (let j = pending.length - 1; j >= 0; j--) {
      const candidate = pending[j]
      if (candidate && rectsConnect(current, candidate)) {
        reached.push(candidate)
        pending.splice(j, 1)
      }
    }
  }
  return pending.length === 0
}

function checkWall(
  wall: Wall,
  floor: Floor,
  path: PlanIssue['path'],
  claimId: ClaimId,
  issues: PlanIssue[],
) {
  claimId(wall.id, path)
  const sameX = wall.a.x === wall.b.x
  const sameZ = wall.a.z === wall.b.z
  if (sameX && sameZ) {
    issues.push({
      code: 'wall-empty',
      message: 'La pared empieza y acaba en el mismo punto',
      path,
      elementId: wall.id,
    })
    return
  }
  if (!sameX && !sameZ) {
    issues.push({
      code: 'wall-slanted',
      message: 'La pared está en diagonal: solo se admiten paredes en ángulo recto',
      path,
      elementId: wall.id,
    })
  }

  const length = wallLengthMeters(wall)
  wall.openings.forEach((opening, o) => {
    const openingPath = [...path, 'openings', o]
    claimId(opening.id, openingPath)
    if (opening.offsetMeters + opening.widthMeters > length + EPSILON) {
      issues.push({
        code: 'opening-outside-wall',
        message: `${openingName(opening)} se sale de la pared, que mide ${length.toFixed(2)} m`,
        path: openingPath,
        elementId: opening.id,
      })
    }
    if (openingTopMeters(opening) > floor.heightMeters + EPSILON) {
      issues.push({
        code: 'opening-too-tall',
        message: `${openingName(opening)} es más alta que la planta, que mide ${floor.heightMeters.toFixed(2)} m`,
        path: openingPath,
        elementId: opening.id,
      })
    }
    const clash = wall.openings
      .slice(0, o)
      .find(
        (other) =>
          opening.offsetMeters < other.offsetMeters + other.widthMeters - EPSILON &&
          other.offsetMeters < opening.offsetMeters + opening.widthMeters - EPSILON,
      )
    if (clash) {
      issues.push({
        code: 'openings-overlap',
        message: `${openingName(opening)} pisa otro hueco de la misma pared`,
        path: openingPath,
        elementId: opening.id,
      })
    }
  })
}

function openingName(opening: Opening) {
  if (opening.kind === 'door') return 'La puerta'
  if (opening.kind === 'window') return 'La ventana'
  return 'La abertura'
}

function openingTopMeters(opening: Opening) {
  if (opening.kind === 'door') return opening.heightMeters
  if (opening.kind === 'window') return opening.sillMeters + opening.heightMeters
  return 0
}

function checkObjects(
  floor: Floor,
  at: PlanIssue['path'],
  claimId: ClaimId,
  seenSubjects: Set<string>,
  issues: PlanIssue[],
) {
  const roomIds = new Set(floor.rooms.map((room) => room.id))
  floor.objects.forEach((object, o) => {
    const path = [...at, 'objects', o]
    claimId(object.id, path)
    if (object.roomId !== null && !roomIds.has(object.roomId)) {
      issues.push({
        code: 'unknown-room',
        message: `El objeto apunta a la sala «${object.roomId}», que no existe en esta planta`,
        path: [...path, 'roomId'],
        elementId: object.id,
      })
    }
    if (object.ref) {
      const key = `${object.ref.type}:${object.ref.id}`
      if (seenSubjects.has(key)) {
        issues.push({
          code: 'duplicate-subject',
          message: 'La misma persona, agente o equipo está colocado dos veces',
          path: [...path, 'ref'],
          elementId: object.id,
        })
      }
      seenSubjects.add(key)
    }
  })
}
