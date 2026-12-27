import type { EventActor, OfficePlan, PlacedObject, PlanSubject } from '@office/contracts'
import type { PlanVersion, PlanVersionInfo, SavePlanRequest } from '@office/contracts/api'
import { desc, eq, sql } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { ApiFailure } from '../../http/failure.ts'
import { listAgentsLive } from '../agents/index.ts'
import { writeAudit } from '../audit/index.ts'
import { listDepartmentCards } from '../org/index.ts'
import { listPersonCards } from '../people/index.ts'
import { type PlanChanges, planChanges } from './changes.ts'
import { floorPlan, placement } from './tables.ts'

type PlanRow = typeof floorPlan.$inferSelect

/** Who changes the plan and how far they reach. There is no default: forgetting it does not compile. */
export interface PlanEditor {
  actor: EventActor
  /** The departments whose rooms they can change. Null is the whole plan. */
  within: string[] | null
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
  const [row] = await tx.select().from(floorPlan).where(eq(floorPlan.version, version))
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
  if (version !== request.baseVersion) {
    throw new ApiFailure(
      'conflict',
      'Alguien ha guardado la planta mientras la editabas. Recárgala para no pisar sus cambios.',
    )
  }
  const current = await readCurrentPlan(tx)
  const changes = current && planChanges(current.plan, request.plan)
  refuseBeyondReach(editor, changes)
  await refuseStrangers(tx, request.plan)

  const savedBy = editor.actor
  const [saved] = await tx
    .insert(floorPlan)
    .values({ version: (version ?? 0) + 1, plan: request.plan, note: request.note, savedBy })
    .returning()
  if (!saved) throw new Error('La planta no se ha guardado')
  await replacePlacements(tx, saved.version, request.plan)
  await writeAudit(tx, {
    actor: savedBy,
    action: 'plan.saved',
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
  const request = { plan: withoutDepartments(plan, known.departments), baseVersion, note }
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
  return savePlan(tx, { plan, baseVersion, note }, { actor: savedBy, within: null })
}

/** Whoever runs a department changes what stands in its rooms, before and after, and nothing else. */
function refuseBeyondReach({ within }: PlanEditor, changes: PlanChanges | null) {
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

const keyOf = (ref: PlanSubject) => `${ref.type}:${ref.id}`

/** What a plan can point to. Devices join when the inventory exists (phase 6). */
async function readKnown(tx: OrgTx) {
  const agents = await listAgentsLive(tx)
  const people = await listPersonCards(tx)
  const departments = await listDepartmentCards(tx)
  return {
    subjects: new Set([
      ...agents.map((agent) => keyOf({ type: 'agent', id: agent.agentId })),
      ...people.map((person) => keyOf({ type: 'person', id: person.personId })),
    ]),
    departments: new Set(departments.map((department) => department.departmentId)),
  }
}

const SUBJECT_NAME = { agent: 'un agente', person: 'una persona', device: 'un equipo' }

/** A reference is only an id inside a JSON: no foreign key stops it from pointing anywhere. */
async function refuseStrangers(tx: OrgTx, plan: OfficePlan) {
  const known = await readKnown(tx)
  const people = plan.floors.flatMap((floor, f) =>
    floor.objects.flatMap(({ ref }, o) =>
      ref && !known.subjects.has(keyOf(ref))
        ? {
            path: ['plan', 'floors', f, 'objects', o, 'ref'],
            message: `Apunta a ${SUBJECT_NAME[ref.type]} que no existe en la empresa`,
          }
        : [],
    ),
  )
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
function withoutDepartments(plan: OfficePlan, known: Set<string>): OfficePlan {
  const isGone = (id: string | null) => id !== null && !known.has(id)
  const floors = plan.floors.map((floor) => ({
    ...floor,
    rooms: floor.rooms.map((room) =>
      isGone(room.departmentId) ? { ...room, departmentId: null } : room,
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
