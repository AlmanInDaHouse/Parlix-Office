import { isDeepStrictEqual } from 'node:util'
import type { EventActor, OfficePlan, PlacedObject, PlanSubject } from '@office/contracts'
import type { PlanVersion, PlanVersionInfo, SavePlanRequest } from '@office/contracts/api'
import { desc, sql } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { ApiFailure } from '../../http/failure.ts'
import { listAgentsLive } from '../agents/index.ts'
import { quoted, writeAudit } from '../audit/index.ts'
import { listDepartmentCards } from '../org/index.ts'
import { listPersonCards } from '../people/index.ts'
import { keyOf, type PlanChanges, planChanges, subjectsIn } from './changes.ts'
import { floorPlan, placement } from './tables.ts'

type PlanRow = typeof floorPlan.$inferSelect

/** Who changes the plan and how far they reach. There is no default: forgetting it does not compile. */
export interface PlanEditor {
  actor: EventActor
  /**
   * The departments whose rooms they can change, and whose people they can seat. Null is all. It is asked
   * when it is their turn: while they waited for others to save, they may have been left without any.
   */
  within(tx: OrgTx): Promise<string[] | null>
}

const infoColumns = {
  version: floorPlan.version,
  savedAt: floorPlan.savedAt,
  savedBy: floorPlan.savedBy,
  note: floorPlan.note,
}
const toInfo = (row: Pick<PlanRow, keyof typeof infoColumns>): PlanVersionInfo => ({
  version: row.version,
  savedAt: row.savedAt.toISOString(),
  savedBy: row.savedBy,
  note: row.note,
})

export async function readCurrentPlan(tx: OrgTx): Promise<PlanVersion | null> {
  const [row] = await tx.select().from(floorPlan).orderBy(desc(floorPlan.version)).limit(1)
  return row ? { info: toInfo(row), plan: row.plan } : null
}

export async function listPlanVersions(tx: OrgTx): Promise<PlanVersionInfo[]> {
  const rows = await tx.select(infoColumns).from(floorPlan).orderBy(desc(floorPlan.version))
  return rows.map(toInfo)
}

export async function readPlanVersion(tx: OrgTx, version: number): Promise<PlanVersion> {
  // As a bigint: a number that does not fit in the column is one that is not there, not an error.
  const isAsked = sql`${floorPlan.version} = ${version}::bigint`
  const [row] = await tx.select().from(floorPlan).where(isAsked)
  if (!row) throw new ApiFailure('not_found', 'Esa versión de la planta no existe.')
  return { info: toInfo(row), plan: row.plan }
}

/** Always adds a version. If somebody saved after `baseVersion`, it refuses instead of overwriting. */
export async function savePlan(
  tx: OrgTx,
  request: SavePlanRequest,
  editor: PlanEditor,
): Promise<PlanVersionInfo> {
  const version = await lockCurrentVersion(tx)
  const within = await editor.within(tx)
  if (version !== request.baseVersion) {
    throw new ApiFailure(
      'conflict',
      'Alguien ha guardado la planta mientras la editabas. Recárgala para no pisar sus cambios.',
    )
  }
  const current = await readCurrentPlan(tx)
  const changes = current && planChanges(current.plan, request.plan)
  const known = await readKnown(tx)
  refuseBeyondReach(within, changes, known)
  refuseStrangers(known, request.plan)

  const savedBy = editor.actor
  const [saved] = await tx
    .insert(floorPlan)
    .values({ version: (version ?? 0) + 1, plan: request.plan, note: request.note, savedBy })
    .returning()
  if (!saved) throw new Error('La planta no se ha guardado')
  await replacePlacements(tx, saved.version, request.plan)
  await writeAudit(tx, {
    topic: 'office',
    actor: savedBy,
    action: 'plan.saved',
    text: `ha guardado la planta ${quoted(request.plan.name)}`,
    details: [
      { label: 'Versión', value: String(saved.version) },
      ...(request.note ? [{ label: 'Nota', value: request.note }] : []),
    ],
    subject: { type: 'floor_plan', id: null, label: request.plan.name },
    departmentId: onlyDepartmentOf(changes),
    data: { version: saved.version, note: request.note },
  })
  return toInfo(saved)
}

/** Saves an old version as a new one, without what the company no longer has. */
export async function restorePlanVersion(
  tx: OrgTx,
  version: number,
  editor: PlanEditor,
): Promise<PlanVersionInfo> {
  const old = await readPlanVersion(tx, version)
  const baseVersion = await lockCurrentVersion(tx)
  const known = await readKnown(tx)
  const { plan, removed } = withoutSubjects(old.plan, (ref) => !known.subjects.has(keyOf(ref)))
  const missing = removed === 1 ? '1 elemento que ya no existe' : `${removed} que ya no existen`
  const note = `Recuperada la versión ${version}${removed > 0 ? `, sin ${missing}` : ''}`
  const isGone = (id: string) => !known.departments.has(id)
  const request = { plan: withoutDepartments(plan, isGone), baseVersion, note }
  return savePlan(tx, request, editor)
}

/**
 * For whoever deletes a person, an agent or a device: takes them off the floor in the same
 * transaction, so the current plan never points to someone who does not exist. It asks for no
 * permission over the room: whoever can delete them can do it wherever they are.
 */
export async function removeFromPlan(
  tx: OrgTx,
  subject: PlanSubject & { label?: string },
  savedBy: EventActor,
): Promise<PlanVersionInfo | null> {
  const baseVersion = await lockCurrentVersion(tx)
  const current = await readCurrentPlan(tx)
  if (!current) return null
  const { plan, removed } = withoutSubjects(current.plan, (ref) => keyOf(ref) === keyOf(subject))
  if (removed === 0) return null
  const note = `Sale de la planta: ${subject.label ?? 'un elemento borrado'}`
  return savePlan(
    tx,
    { plan, baseVersion, note },
    {
      actor: savedBy,
      within: async () => null,
    },
  )
}

/**
 * For whoever deletes a department: its rooms are left without an owner in the same transaction. If not,
 * nobody could save the plan again, because it would have a department that does not exist.
 */
export async function releaseRooms(
  tx: OrgTx,
  department: { id: string; name: string },
  savedBy: EventActor,
): Promise<PlanVersionInfo | null> {
  const baseVersion = await lockCurrentVersion(tx)
  const current = await readCurrentPlan(tx)
  if (!current) return null
  const plan = withoutDepartments(current.plan, (id) => id === department.id)
  if (isDeepStrictEqual(plan, current.plan)) return null
  const note = `Se borra ${quoted(department.name)}: sus salas quedan sin departamento`
  return savePlan(tx, { plan, baseVersion, note }, { actor: savedBy, within: async () => null })
}

/**
 * Whoever runs a department changes what stands in its rooms, before and after, and nothing else. Nor
 * do they decide where somebody of another department sits, also when they had no place yet.
 */
function refuseBeyondReach(within: string[] | null, changes: PlanChanges | null, known: Known) {
  if (within === null) return
  if (!changes) {
    throw new ApiFailure('forbidden', 'La primera planta la guarda quien administra la empresa.')
  }
  const beyond = [...changes.departments].some((id) => id === null || !within.includes(id))
  if (changes.building || beyond) {
    throw new ApiFailure(
      'forbidden',
      'Solo puedes cambiar lo que hay en las salas de tus departamentos. El resto de la planta, y también las salas y las paredes, lo cambia quien administra la empresa.',
    )
  }
  const outsiders = changes.arrivals.flatMap(({ ref, path }) => {
    const who = known.subjects.get(keyOf(ref))
    if (!who?.departmentId || within.includes(who.departmentId)) return []
    return { path, message: `${who.name} es de otro departamento` }
  })
  if (outsiders.length > 0) {
    throw new ApiFailure(
      'forbidden',
      'Solo puedes colocar a personas y agentes de tus departamentos, o que no sean de ninguno. A los demás los coloca quien administra la empresa.',
      outsiders,
    )
  }
}

/** So that whoever runs the department finds it in their part of the audit log. */
function onlyDepartmentOf(changes: PlanChanges | null) {
  if (!changes || changes.building || changes.departments.size !== 1) return null
  const [departmentId = null] = changes.departments
  return departmentId
}

/** Two people saving at once: the second waits here and then finds the version of the first. */
async function lockCurrentVersion(tx: OrgTx): Promise<number | null> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('floor_plan'), hashtext(${tx.orgId}))`)
  const [latest] = await tx
    .select({ version: floorPlan.version })
    .from(floorPlan)
    .orderBy(desc(floorPlan.version))
    .limit(1)
  return latest?.version ?? null
}

/** What a plan can point to. Devices join when the inventory exists (phase 6). */
interface Known {
  /** By `keyOf`. */
  subjects: Map<string, { name: string; departmentId: string | null }>
  departments: Set<string>
}

async function readKnown(tx: OrgTx): Promise<Known> {
  const subjects: Known['subjects'] = new Map()
  for (const agent of await listAgentsLive(tx)) {
    subjects.set(keyOf({ type: 'agent', id: agent.agentId }), agent)
  }
  for (const person of await listPersonCards(tx)) {
    subjects.set(keyOf({ type: 'person', id: person.personId }), person)
  }
  const departments = await listDepartmentCards(tx)
  return { subjects, departments: new Set(departments.map(({ departmentId }) => departmentId)) }
}

const SUBJECT_NAME = { agent: 'un agente', person: 'una persona', device: 'un equipo' }

/** A reference is only an id inside a JSON: no foreign key stops it from pointing anywhere. */
function refuseStrangers(known: Known, plan: OfficePlan) {
  const people = subjectsIn(plan)
    .filter(({ ref }) => !known.subjects.has(keyOf(ref)))
    .map(({ ref, path }) => ({
      path,
      message: `Apunta a ${SUBJECT_NAME[ref.type]} que no existe en la empresa`,
    }))
  if (people.length > 0) {
    throw new ApiFailure('invalid', 'La planta coloca a alguien que no está en la empresa.', people)
  }
  const rooms = plan.floors.flatMap((floor, f) =>
    floor.rooms.flatMap(({ name, departmentId }, r) =>
      departmentId !== null && !known.departments.has(departmentId)
        ? {
            path: ['plan', 'floors', f, 'rooms', r, 'departmentId'],
            message: `«${name}» es de un departamento que no existe en la empresa`,
          }
        : [],
    ),
  )
  if (rooms.length > 0) {
    throw new ApiFailure(
      'invalid',
      'La planta tiene salas de un departamento que no está en la empresa.',
      rooms,
    )
  }
}

/** A figure goes away with whom it stands for; furniture stays, without an owner. */
function withoutSubjects(plan: OfficePlan, isGone: (ref: PlanSubject) => boolean) {
  let removed = 0
  const clean = (object: PlacedObject): PlacedObject[] => {
    if (!object.ref || !isGone(object.ref)) return [object]
    removed++
    return object.piece.startsWith('avatar.') ? [] : [{ ...object, ref: null }]
  }
  const floors = plan.floors.map((floor) => ({ ...floor, objects: floor.objects.flatMap(clean) }))
  return { plan: { ...plan, floors }, removed }
}

/** The room stays, waiting for somebody to say whose it is now. */
function withoutDepartments(plan: OfficePlan, isGone: (id: string) => boolean): OfficePlan {
  const floors = plan.floors.map((floor) => ({
    ...floor,
    rooms: floor.rooms.map((room) =>
      room.departmentId && isGone(room.departmentId) ? { ...room, departmentId: null } : room,
    ),
  }))
  return { ...plan, floors }
}

async function replacePlacements(tx: OrgTx, version: number, plan: OfficePlan) {
  await tx.delete(placement)
  const rows = plan.floors.flatMap((floor) =>
    floor.objects.flatMap((object) =>
      object.ref
        ? {
            subjectType: object.ref.type,
            subjectId: object.ref.id,
            planVersion: version,
            floorId: floor.id,
            roomId: object.roomId,
            objectId: object.id,
          }
        : [],
    ),
  )
  if (rows.length > 0) await tx.insert(placement).values(rows)
}
